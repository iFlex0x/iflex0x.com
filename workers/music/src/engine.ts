import {
    HISTORY_OVERLAP_MS,
    HISTORY_PAGE_LIMIT,
    HTTP_TIMEOUT_MS,
    MAX_HISTORY_PAGES,
    MAX_SEEN_EVENTS,
    PERSIST_HEARTBEAT_MS,
    REFRESH_MIN_MS,
    emptyState,
    legacyTrack,
    parseLanyardObservation,
    parseSpotifyHistory,
    parseSpotifyPlayback,
    publicSnapshot,
    type HistoryEvent,
    type PlaybackEvent,
    type Provider,
    type PublicTrack,
    type StoredState,
    type TrackSnapshot,
} from "./state.ts";

const DISCORD_USER = "1007939118925361212";
const TOKEN_URL = "https://accounts.spotify.com/api/token";
const API_BASE = "https://api.spotify.com";
const LANYARD_URL = `https://api.lanyard.rest/v1/users/${DISCORD_USER}`;
const TICK_MIN_MS = 2_000;
const BASE_BACKOFF_MS = 5_000;
const MAX_BACKOFF_MS = 5 * 60_000;

export interface DurableStorage {
    get<T>(key: string): Promise<T | undefined>;
    put<T>(key: string, value: T): Promise<void>;
    getAlarm(): Promise<number | null>;
    setAlarm(at: number): Promise<void>;
    deleteAlarm(): Promise<void>;
}

export interface ListenKv {
    get(key: string, type: "json"): Promise<unknown>;
    put(key: string, value: string): Promise<void>;
}

export type EngineEnv = {
    Z_LISTEN: ListenKv;
    SPOTIFY_CLIENT_ID?: string;
    SPOTIFY_CLIENT_SECRET?: string;
    SPOTIFY_REFRESH_TOKEN?: string;
};

type EngineOptions = {
    now?: () => number;
    fetch?: typeof fetch;
    random?: () => number;
    log?: (entry: Record<string, unknown>) => void;
};

type SpotifyConfig = { clientId: string; clientSecret: string; refreshToken: string };
type AuthRecord = { refreshToken: string; envFingerprint: string };

type ApiResult =
    | { kind: "ok"; data: unknown }
    | { kind: "unauthorized" }
    | { kind: "rate_limited"; retryAfterAt: number }
    | { kind: "error" }
    | { kind: "failed" };

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value);
}

function validTrack(value: unknown): value is TrackSnapshot {
    if (!isRecord(value)) return false;
    const source = value.source;
    const basis = value.timeBasis;
    return (
        typeof value.id === "string" &&
        /^[A-Za-z0-9]{1,64}$/.test(value.id) &&
        typeof value.song === "string" &&
        value.song.length > 0 &&
        typeof value.artist === "string" &&
        typeof value.art === "string" &&
        typeof value.t === "number" &&
        Number.isFinite(value.t) &&
        value.t > 0 &&
        typeof value.observedAt === "number" &&
        Number.isFinite(value.observedAt) &&
        value.observedAt > 0 &&
        (source === "spotify" || source === "lanyard" || source === "legacy") &&
        (basis === "played_at" ||
            basis === "started_at" ||
            basis === "estimated" ||
            basis === "observed" ||
            basis === "legacy")
    );
}

function normalizeState(raw: unknown): StoredState | null {
    if (!isRecord(raw) || raw.version !== 1) return null;
    const phase = raw.phase;
    const status = raw.status;
    const provider = raw.provider;
    if (phase !== "playing" && phase !== "paused" && phase !== "stopped") return null;
    if (
        status !== "ok" &&
        status !== "degraded" &&
        status !== "error" &&
        status !== "rate_limited" &&
        status !== "revoked"
    )
        return null;
    if (provider !== null && provider !== "spotify" && provider !== "lanyard") return null;
    const track = raw.track === null ? null : validTrack(raw.track) ? raw.track : null;
    if (raw.track !== null && !track) return null;
    return {
        version: 1,
        track,
        phase,
        liveConfirmedAt: finite(raw.liveConfirmedAt) ? raw.liveConfirmedAt : null,
        lastSyncAt: finite(raw.lastSyncAt) ? raw.lastSyncAt : null,
        status,
        retryAfter: finite(raw.retryAfter) ? raw.retryAfter : null,
        historyCursor: finite(raw.historyCursor) ? raw.historyCursor : null,
        seenEvents: Array.isArray(raw.seenEvents)
            ? raw.seenEvents
                  .filter((item): item is string => typeof item === "string")
                  .slice(-MAX_SEEN_EVENTS)
            : [],
        provider,
        envFingerprint: typeof raw.envFingerprint === "string" ? raw.envFingerprint : null,
    };
}

function parseRetryAfter(value: string | null, now: number): number | null {
    if (!value) return null;
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) return now + Number(trimmed) * 1000;
    const date = Date.parse(trimmed);
    return Number.isFinite(date) ? Math.max(now + 1000, date) : null;
}

function trackDisplay(track: TrackSnapshot) {
    return {
        song: track.song,
        artist: track.artist,
        art: track.art,
        id: track.id,
        t: track.t,
        observedAt: track.observedAt,
        source: track.source,
        timeBasis: track.timeBasis,
    };
}

function stateSignature(state: StoredState, now: number): string {
    return JSON.stringify({
        track: state.track ? trackDisplay(state.track) : null,
        phase: state.phase,
        status: state.status,
        retryAfter: state.retryAfter,
        historyCursor: state.historyCursor,
        seenEvents: state.seenEvents,
        provider: state.provider,
        envFingerprint: state.envFingerprint,
        live: publicSnapshot(state, now).live,
    });
}

function kvKey(state: StoredState, now: number): string {
    const snapshot = publicSnapshot(state, now);
    if (!("id" in snapshot)) return JSON.stringify({ live: false });
    return JSON.stringify({
        song: snapshot.song,
        artist: snapshot.artist,
        art: snapshot.art,
        id: snapshot.id,
        t: snapshot.t,
        live: snapshot.live,
        observedAt: state.track?.observedAt ?? null,
        source: state.track?.source ?? null,
    });
}

export class ListeningService {
    private state: StoredState = emptyState();
    private readyPromise: Promise<void> | null = null;
    private syncPromise: Promise<void> | null = null;
    private lastAttemptAt = 0;
    private lastPersistAt = 0;
    private lastKvKey: string | null = null;
    private accessToken: string | null = null;
    private accessTokenExpiresAt = 0;
    private auth: AuthRecord | null = null;
    private failures = 0;
    private providerAttempted = false;
    private readonly storage: DurableStorage;
    private readonly env: EngineEnv;
    private readonly now: () => number;
    private readonly fetcher: typeof fetch;
    private readonly random: () => number;
    private readonly log: (entry: Record<string, unknown>) => void;

    constructor(storage: DurableStorage, env: EngineEnv, options: EngineOptions = {}) {
        this.storage = storage;
        this.env = env;
        this.now = options.now ?? (() => Date.now());
        this.fetcher = options.fetch ?? globalThis.fetch.bind(globalThis);
        this.random = options.random ?? Math.random;
        this.log = options.log ?? (() => {});
    }

    private ensureReady(): Promise<void> {
        if (!this.readyPromise) {
            this.readyPromise = this.load().catch((error) => {
                this.readyPromise = null;
                throw error;
            });
        }
        return this.readyPromise;
    }

    private async load(): Promise<void> {
        const saved = normalizeState(await this.storage.get<StoredState>("state"));
        const auth = await this.storage.get<AuthRecord>("auth");
        if (
            isRecord(auth) &&
            typeof auth.refreshToken === "string" &&
            auth.refreshToken &&
            typeof auth.envFingerprint === "string"
        ) {
            this.auth = { refreshToken: auth.refreshToken, envFingerprint: auth.envFingerprint };
        }
        if (saved) {
            this.state = saved;
            this.lastPersistAt = saved.lastSyncAt ?? 0;
        } else {
            this.state = emptyState();
            try {
                const live = await this.env.Z_LISTEN.get("live", "json");
                const last = await this.env.Z_LISTEN.get("last", "json");
                const legacy = legacyTrack(live, last);
                if (legacy) this.state.track = legacy;
            } catch {
                this.log({ event: "music_legacy", error: "read_failed" });
            }
            await this.storage.put("state", this.state);
            this.lastPersistAt = this.now();
        }
        try {
            const display = await this.env.Z_LISTEN.get("display", "json");
            if (isRecord(display)) {
                if (typeof display.id === "string") {
                    this.lastKvKey = JSON.stringify({
                        song: display.song,
                        artist: display.artist,
                        art: display.art,
                        id: display.id,
                        t: display.t,
                        live: display.live === true,
                        observedAt: display.observedAt ?? null,
                        source: display.source ?? null,
                    });
                } else if (display.live === false) {
                    this.lastKvKey = JSON.stringify({ live: false });
                }
            }
        } catch {
            this.lastKvKey = null;
        }
    }

    private spotifyConfig(): SpotifyConfig | null {
        const clientId = this.env.SPOTIFY_CLIENT_ID?.trim();
        const clientSecret = this.env.SPOTIFY_CLIENT_SECRET?.trim();
        const refreshToken = this.env.SPOTIFY_REFRESH_TOKEN?.trim();
        if (!clientId && !clientSecret && !refreshToken) return null;
        if (!clientId || !clientSecret || !refreshToken) return null;
        return { clientId, clientSecret, refreshToken };
    }

    private async fingerprint(config: SpotifyConfig): Promise<string> {
        const bytes = new TextEncoder().encode(
            `${config.clientId}\0${config.clientSecret}\0${config.refreshToken}`,
        );
        const digest = await crypto.subtle.digest("SHA-256", bytes);
        return Array.from(new Uint8Array(digest).slice(0, 16), (byte) =>
            byte.toString(16).padStart(2, "0"),
        ).join("");
    }

    private backoffMs(): number {
        const base = Math.min(
            BASE_BACKOFF_MS * 2 ** Math.max(0, this.failures - 1),
            MAX_BACKOFF_MS,
        );
        return base + Math.floor(base * 0.25 * this.random());
    }

    private markError(now: number): void {
        this.failures = Math.min(this.failures + 1, 10);
        this.state.status = "error";
        this.state.retryAfter = now + this.backoffMs();
    }

    private markRateLimited(now: number, retryAfterAt: number | null): void {
        this.state.status = "rate_limited";
        this.state.retryAfter = Math.max(now + 1000, retryAfterAt ?? now + this.backoffMs());
    }

    private markRevoked(): void {
        this.state.status = "revoked";
        this.state.retryAfter = null;
        this.state.liveConfirmedAt = null;
        this.failures = 0;
        this.accessToken = null;
        this.accessTokenExpiresAt = 0;
    }

    private async request(url: string, init: RequestInit): Promise<Response> {
        return await this.fetcher(url, {
            ...init,
            signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
        });
    }

    private async getAccessToken(
        now: number,
        config: SpotifyConfig,
        envFingerprint: string,
        force = false,
    ): Promise<string | null> {
        if (!force && this.accessToken && now < this.accessTokenExpiresAt - 10_000) {
            return this.accessToken;
        }
        const usableAuth =
            this.auth && this.auth.envFingerprint === envFingerprint
                ? this.auth.refreshToken
                : null;
        const refreshToken = usableAuth ?? config.refreshToken;
        let response: Response;
        try {
            response = await this.request(TOKEN_URL, {
                method: "POST",
                headers: {
                    Authorization: `Basic ${btoa(`${config.clientId}:${config.clientSecret}`)}`,
                    "Content-Type": "application/x-www-form-urlencoded",
                    Accept: "application/json",
                },
                body: new URLSearchParams({
                    grant_type: "refresh_token",
                    refresh_token: refreshToken,
                }).toString(),
            });
        } catch {
            this.markError(now);
            return null;
        }
        if (response.status === 429) {
            this.markRateLimited(
                now,
                parseRetryAfter(response.headers.get("retry-after"), now) ?? now + this.backoffMs(),
            );
            return null;
        }
        let body: Record<string, unknown> | null = null;
        try {
            const parsed: unknown = await response.json();
            if (isRecord(parsed)) body = parsed;
        } catch {
            body = null;
        }
        if (!response.ok) {
            const error = typeof body?.error === "string" ? body.error : "";
            if (
                (response.status === 400 || response.status === 401) &&
                (error === "invalid_grant" ||
                    error === "invalid_client" ||
                    error === "invalid_token" ||
                    error === "unauthorized_client")
            ) {
                this.markRevoked();
                return null;
            }
            this.markError(now);
            return null;
        }
        if (
            !body ||
            typeof body.access_token !== "string" ||
            !body.access_token ||
            !finite(body.expires_in) ||
            body.expires_in <= 0
        ) {
            this.markError(now);
            return null;
        }
        this.accessToken = body.access_token;
        this.accessTokenExpiresAt = now + body.expires_in * 1000;
        if (
            typeof body.refresh_token === "string" &&
            body.refresh_token &&
            body.refresh_token !== refreshToken
        ) {
            const auth: AuthRecord = {
                refreshToken: body.refresh_token,
                envFingerprint,
            };
            await this.storage.put("auth", auth);
            this.auth = auth;
            this.log({ event: "music_auth", action: "rotated" });
        }
        return this.accessToken;
    }

    private async apiGet(path: string, token: string, now: number): Promise<ApiResult> {
        let response: Response;
        try {
            response = await this.request(`${API_BASE}${path}`, {
                method: "GET",
                headers: {
                    Authorization: `Bearer ${token}`,
                    Accept: "application/json",
                },
            });
        } catch {
            return { kind: "error" };
        }
        if (response.status === 204) return { kind: "ok", data: null };
        if (response.status === 200) {
            try {
                const data: unknown = await response.json();
                return { kind: "ok", data };
            } catch {
                return { kind: "error" };
            }
        }
        if (response.status === 401) return { kind: "unauthorized" };
        if (response.status === 429) {
            return {
                kind: "rate_limited",
                retryAfterAt:
                    parseRetryAfter(response.headers.get("retry-after"), now) ??
                    now + this.backoffMs(),
            };
        }
        return { kind: "error" };
    }

    private async callApi(
        path: string,
        now: number,
        config: SpotifyConfig,
        envFingerprint: string,
    ): Promise<ApiResult> {
        const token = await this.getAccessToken(now, config, envFingerprint);
        if (!token) return { kind: "failed" };
        let result = await this.apiGet(path, token, now);
        if (result.kind === "unauthorized") {
            this.accessToken = null;
            this.accessTokenExpiresAt = 0;
            const refreshed = await this.getAccessToken(now, config, envFingerprint, true);
            if (!refreshed) return { kind: "failed" };
            result = await this.apiGet(path, refreshed, now);
            if (result.kind === "unauthorized") return { kind: "error" };
        }
        return result;
    }

    private applyHistory(events: HistoryEvent[], now: number): boolean {
        if (!events.length) return false;
        const seen = new Set(this.state.seenEvents);
        const fresh: HistoryEvent[] = [];
        for (const event of events) {
            if (seen.has(event.eventKey)) continue;
            seen.add(event.eventKey);
            fresh.push(event);
        }
        if (fresh.length) {
            const keys = fresh.map((event) => event.eventKey);
            this.state.seenEvents = [...this.state.seenEvents, ...keys].slice(-MAX_SEEN_EVENTS);
        }
        let best: HistoryEvent | null = null;
        for (const event of fresh) {
            if (
                !best ||
                event.eventAt > best.eventAt ||
                (event.eventAt === best.eventAt && event.eventKey > best.eventKey)
            ) {
                best = event;
            }
        }
        if (!best) return false;
        const current = this.state.track;
        if (!current || best.eventAt > current.t) {
            this.state.track = {
                ...best.track,
                t: best.eventAt,
                observedAt: now,
                source: "spotify",
                timeBasis: "played_at",
            };
            return true;
        }
        if (
            current.source === "spotify" &&
            current.timeBasis === "estimated" &&
            current.id === best.track.id &&
            best.eventAt <= current.t &&
            current.t - best.eventAt <= 5 * 60_000
        ) {
            this.state.track = {
                ...current,
                ...best.track,
                t: best.eventAt,
                observedAt: now,
                timeBasis: "played_at",
            };
        }
        return false;
    }

    private applyPlayback(event: PlaybackEvent, now: number): void {
        if (event.kind === "inactive") {
            this.state.phase = "stopped";
            this.state.liveConfirmedAt = null;
            return;
        }
        const current = this.state.track;
        const core = event.track;
        if (current && current.id === core.id) {
            const metadataChanged =
                current.song !== core.song ||
                current.artist !== core.artist ||
                current.art !== core.art ||
                current.source !== "spotify";
            let next: TrackSnapshot = {
                ...current,
                song: core.song,
                artist: core.artist,
                art: core.art,
                source: "spotify",
                observedAt: metadataChanged ? now : current.observedAt,
            };
            if (event.kind === "playing" && this.state.phase === "stopped") {
                if (current.timeBasis === "played_at") {
                    // Exact history time wins over an estimate.
                } else {
                    const estimate =
                        event.progressMs === null ? now : Math.max(1, now - event.progressMs);
                    if (estimate > current.t) {
                        next = {
                            ...next,
                            t: estimate,
                            observedAt: now,
                            timeBasis: event.progressMs === null ? "observed" : "estimated",
                        };
                    }
                }
            }
            this.state.track = next;
            if (event.kind === "playing") {
                this.state.phase = "playing";
                this.state.liveConfirmedAt = now;
            } else {
                this.state.phase = "paused";
                this.state.liveConfirmedAt = null;
            }
            return;
        }
        const estimate = event.progressMs === null ? now : Math.max(1, now - event.progressMs);
        this.state.track = {
            ...core,
            t: estimate,
            observedAt: now,
            source: "spotify",
            timeBasis: event.progressMs === null ? "observed" : "estimated",
        };
        if (event.kind === "playing") {
            this.state.phase = "playing";
            this.state.liveConfirmedAt = now;
        } else {
            this.state.phase = "paused";
            this.state.liveConfirmedAt = null;
        }
    }

    private async syncSpotify(
        now: number,
        config: SpotifyConfig,
        envFingerprint: string,
    ): Promise<void> {
        this.providerAttempted = true;
        const initialToken = await this.getAccessToken(now, config, envFingerprint);
        if (!initialToken) return;

        const playbackResult = await this.callApi("/v1/me/player", now, config, envFingerprint);
        if (playbackResult.kind === "rate_limited") {
            this.markRateLimited(now, playbackResult.retryAfterAt);
            return;
        }
        if (playbackResult.kind === "failed") return;
        let playbackFailed = playbackResult.kind === "error";
        let playback: PlaybackEvent | null = null;
        if (!playbackFailed && playbackResult.kind === "ok") {
            playback = parseSpotifyPlayback(playbackResult.data, now);
            if (!playback) playbackFailed = true;
        }

        const events: HistoryEvent[] = [];
        let latestPlayedAt: number | null = null;
        let historyFailed = false;
        let historyRetryAt: number | null = null;
        let pageAfter =
            this.state.historyCursor === null
                ? null
                : Math.max(0, this.state.historyCursor - HISTORY_OVERLAP_MS);
        let pages = 0;
        while (pages < MAX_HISTORY_PAGES) {
            const query = new URLSearchParams({ limit: String(HISTORY_PAGE_LIMIT) });
            if (pageAfter !== null) query.set("after", String(pageAfter));
            const historyResult = await this.callApi(
                `/v1/me/player/recently-played?${query.toString()}`,
                now,
                config,
                envFingerprint,
            );
            if (historyResult.kind === "failed") return;
            if (historyResult.kind === "rate_limited") {
                historyFailed = true;
                historyRetryAt = historyResult.retryAfterAt;
                break;
            }
            if (historyResult.kind === "error" || historyResult.kind === "unauthorized") {
                historyFailed = true;
                break;
            }
            if (historyResult.kind !== "ok") {
                historyFailed = true;
                break;
            }
            const page = parseSpotifyHistory(historyResult.data);
            if (!page) {
                historyFailed = true;
                break;
            }
            events.push(...page.events);
            if (page.latestPlayedAt !== null) {
                latestPlayedAt =
                    latestPlayedAt === null
                        ? page.latestPlayedAt
                        : Math.max(latestPlayedAt, page.latestPlayedAt);
            }
            pages++;
            if (page.items < HISTORY_PAGE_LIMIT || page.latestPlayedAt === null) break;
            if (pageAfter !== null && page.latestPlayedAt <= pageAfter) break;
            pageAfter = page.latestPlayedAt;
        }

        const historyNewer = this.applyHistory(events, now);
        if (latestPlayedAt !== null) {
            this.state.historyCursor = Math.max(this.state.historyCursor ?? 0, latestPlayedAt);
        }

        if (playbackFailed) {
            if (historyNewer) {
                this.state.phase = "stopped";
                this.state.liveConfirmedAt = null;
            }
            if (historyFailed) {
                this.markError(now);
            } else {
                this.state.status = "degraded";
                this.state.retryAfter = now + 5_000;
                this.state.lastSyncAt = now;
                this.failures = 0;
            }
            return;
        }
        if (playback) this.applyPlayback(playback, now);
        this.state.lastSyncAt = now;
        this.failures = 0;
        if (historyRetryAt !== null) {
            this.markRateLimited(now, historyRetryAt);
        } else if (historyFailed) {
            this.state.status = "degraded";
            this.state.retryAfter = null;
        } else {
            this.state.status = "ok";
            this.state.retryAfter = null;
        }
    }

    private async syncLanyard(now: number): Promise<void> {
        this.providerAttempted = true;
        let response: Response;
        try {
            response = await this.request(LANYARD_URL, {
                method: "GET",
                headers: { Accept: "application/json" },
            });
        } catch {
            this.markError(now);
            return;
        }
        if (response.status === 429) {
            this.markRateLimited(
                now,
                parseRetryAfter(response.headers.get("retry-after"), now) ?? now + this.backoffMs(),
            );
            return;
        }
        if (!response.ok) {
            this.markError(now);
            return;
        }
        let payload: unknown;
        try {
            payload = await response.json();
        } catch {
            this.markError(now);
            return;
        }
        const observation = parseLanyardObservation(payload, now);
        if (!observation) {
            this.markError(now);
            return;
        }
        if (observation.kind === "inactive") {
            this.state.phase = "stopped";
            this.state.liveConfirmedAt = null;
            this.state.status = "ok";
            this.state.retryAfter = null;
            this.state.lastSyncAt = now;
            this.failures = 0;
            return;
        }
        const current = this.state.track;
        const hasStart = observation.eventAt !== observation.observedAt;
        let next: TrackSnapshot;
        if (current && current.id === observation.track.id) {
            const samePlay = !hasStart || Math.abs(current.t - observation.eventAt) <= 2000;
            const metadataChanged =
                current.song !== observation.track.song ||
                current.artist !== observation.track.artist ||
                current.art !== observation.track.art ||
                current.source !== "lanyard";
            if (samePlay) {
                next = {
                    ...current,
                    song: observation.track.song,
                    artist: observation.track.artist,
                    art: observation.track.art,
                    source: "lanyard",
                    observedAt: metadataChanged ? now : current.observedAt,
                };
            } else {
                next = {
                    ...observation.track,
                    t: observation.eventAt,
                    observedAt: now,
                    source: "lanyard",
                    timeBasis: hasStart ? "started_at" : "observed",
                };
            }
        } else {
            next = {
                ...observation.track,
                t: observation.eventAt,
                observedAt: now,
                source: "lanyard",
                timeBasis: hasStart ? "started_at" : "observed",
            };
        }
        this.state.track = next;
        this.state.phase = "playing";
        this.state.liveConfirmedAt = now;
        this.state.status = "ok";
        this.state.retryAfter = null;
        this.state.lastSyncAt = now;
        this.failures = 0;
    }

    private async runSync(now: number): Promise<void> {
        this.providerAttempted = false;
        const beforeSignature = stateSignature(this.state, now);
        const beforeKv = kvKey(this.state, now);
        try {
            const config = this.spotifyConfig();
            const provider: Provider = config ? "spotify" : "lanyard";
            if (this.state.provider !== provider) {
                this.state.provider = provider;
                this.state.status = "ok";
                this.state.retryAfter = null;
                this.state.envFingerprint = null;
                this.state.historyCursor = null;
                this.failures = 0;
                this.accessToken = null;
                this.accessTokenExpiresAt = 0;
            }
            if (config) {
                const envFingerprint = await this.fingerprint(config);
                if (this.state.envFingerprint !== envFingerprint) {
                    this.state.envFingerprint = envFingerprint;
                    this.state.status = "ok";
                    this.state.retryAfter = null;
                    this.failures = 0;
                    this.accessToken = null;
                    this.accessTokenExpiresAt = 0;
                }
                if (this.state.status === "revoked") return;
                await this.syncSpotify(now, config, envFingerprint);
            } else {
                await this.syncLanyard(now);
            }
        } finally {
            const changed =
                stateSignature(this.state, now) !== beforeSignature ||
                kvKey(this.state, now) !== beforeKv;
            const heartbeatDue = now - this.lastPersistAt >= PERSIST_HEARTBEAT_MS;
            if (changed || (heartbeatDue && this.providerAttempted)) {
                try {
                    await this.storage.put("state", this.state);
                    this.lastPersistAt = now;
                } catch {
                    this.log({
                        event: "music_state",
                        provider: this.state.provider,
                        status: this.state.status,
                        phase: this.state.phase,
                        error: "persist_failed",
                    });
                }
            }
            await this.updateKv(now);
            if (this.providerAttempted || changed) {
                const snapshot = publicSnapshot(this.state, now);
                this.log({
                    event: "music_sync",
                    at: now,
                    provider: this.state.provider,
                    status: this.state.status,
                    phase: this.state.phase,
                    live: snapshot.live,
                    trackId: this.state.track?.id ?? null,
                    eventAt: this.state.track?.t ?? null,
                    observedAt: this.state.track?.observedAt ?? null,
                    lastSyncAt: this.state.lastSyncAt,
                    retryAt: this.state.retryAfter,
                });
            }
        }
    }

    private async updateKv(now: number): Promise<void> {
        const key = kvKey(this.state, now);
        if (key === this.lastKvKey) return;
        const snapshot = publicSnapshot(this.state, now);
        try {
            await this.env.Z_LISTEN.put(
                "display",
                JSON.stringify({
                    ...snapshot,
                    observedAt: this.state.track?.observedAt ?? null,
                    eventAt: this.state.track?.t ?? null,
                    source: this.state.track?.source ?? null,
                    lastSyncAt: this.state.lastSyncAt,
                }),
            );
            this.lastKvKey = key;
        } catch {
            this.log({ event: "music_kv", error: "write_failed" });
        }
    }

    private nextAlarmDelay(now: number): number | null {
        if (this.state.status === "revoked") return null;
        if (this.state.retryAfter !== null) return Math.max(1000, this.state.retryAfter - now);
        const provider: Provider =
            this.state.provider ?? (this.spotifyConfig() ? "spotify" : "lanyard");
        if (provider === "spotify") {
            if (this.state.phase === "playing") return 10_000;
            if (this.state.phase === "paused") return 30_000;
            return 60_000;
        }
        return 15_000;
    }

    private async ensureAlarm(now: number): Promise<void> {
        const delay = this.nextAlarmDelay(now);
        const existing = await this.storage.getAlarm();
        if (delay === null) {
            if (existing !== null) await this.storage.deleteAlarm();
            return;
        }
        const next = Math.max(now + 1000, now + delay);
        if (existing === null || Math.abs(existing - next) > 1000) {
            await this.storage.setAlarm(next);
        }
    }

    private async refreshIfStale(now: number, minInterval: number): Promise<void> {
        await this.ensureReady();
        if (this.syncPromise) {
            await this.syncPromise;
            return;
        }
        if (this.state.retryAfter !== null && now < this.state.retryAfter) return;
        if (now - this.lastAttemptAt < minInterval) return;
        this.lastAttemptAt = now;
        const task = this.runSync(now)
            .catch(() => {
                this.markError(now);
                this.log({
                    event: "music_sync",
                    at: now,
                    provider: this.state.provider,
                    status: "error",
                    phase: this.state.phase,
                    error: "internal",
                });
            })
            .finally(() => {
                if (this.syncPromise === task) this.syncPromise = null;
            });
        this.syncPromise = task;
        await task;
    }

    async getSnapshot(): Promise<PublicTrack> {
        await this.ensureReady();
        const now = this.now();
        await this.refreshIfStale(now, REFRESH_MIN_MS);
        await this.updateKv(this.now());
        await this.ensureAlarm(this.now());
        return publicSnapshot(this.state, this.now());
    }

    async tick(): Promise<PublicTrack> {
        await this.ensureReady();
        const now = this.now();
        await this.refreshIfStale(now, TICK_MIN_MS);
        await this.updateKv(this.now());
        await this.ensureAlarm(this.now());
        return publicSnapshot(this.state, this.now());
    }
}
