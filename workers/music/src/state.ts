export const LIVE_FRESHNESS_MS = 35_000;
export const REFRESH_MIN_MS = 4_000;
export const PERSIST_HEARTBEAT_MS = 60_000;
export const HISTORY_OVERLAP_MS = 10 * 60_000;
export const HISTORY_PAGE_LIMIT = 50;
export const MAX_HISTORY_PAGES = 4;
export const MAX_SEEN_EVENTS = 200;
export const HTTP_TIMEOUT_MS = 4_500;

export type TrackSource = "spotify" | "lanyard" | "legacy";
export type TimeBasis = "played_at" | "started_at" | "estimated" | "observed" | "legacy";
export type Phase = "playing" | "paused" | "stopped";
export type SyncStatus = "ok" | "degraded" | "error" | "rate_limited" | "revoked";
export type Provider = "spotify" | "lanyard";

export type TrackCore = {
    id: string;
    song: string;
    artist: string;
    art: string;
};

export type TrackSnapshot = TrackCore & {
    t: number;
    observedAt: number;
    source: TrackSource;
    timeBasis: TimeBasis;
};

export type StoredState = {
    version: 1;
    track: TrackSnapshot | null;
    phase: Phase;
    liveConfirmedAt: number | null;
    lastSyncAt: number | null;
    status: SyncStatus;
    retryAfter: number | null;
    historyCursor: number | null;
    seenEvents: string[];
    provider: Provider | null;
    envFingerprint: string | null;
};

export type PublicTrack =
    | {
          song: string;
          artist: string;
          art: string;
          id: string;
          t: number;
          live: boolean;
      }
    | { live: false };

export type PlaybackEvent =
    | {
          kind: "playing" | "paused";
          track: TrackCore;
          progressMs: number | null;
          observedAt: number;
      }
    | { kind: "inactive"; observedAt: number };

export type HistoryEvent = {
    track: TrackCore;
    eventAt: number;
    eventKey: string;
};

export type HistoryPage = {
    events: HistoryEvent[];
    latestPlayedAt: number | null;
    items: number;
};

export type LanyardObservation =
    | {
          kind: "playing";
          track: TrackCore;
          eventAt: number;
          observedAt: number;
      }
    | { kind: "inactive"; observedAt: number };

export function emptyState(): StoredState {
    return {
        version: 1,
        track: null,
        phase: "stopped",
        liveConfirmedAt: null,
        lastSyncAt: null,
        status: "ok",
        retryAfter: null,
        historyCursor: null,
        seenEvents: [],
        provider: null,
        envFingerprint: null,
    };
}

function record(value: unknown): Record<string, unknown> | null {
    return typeof value === "object" && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

function text(value: unknown, max: number): string {
    return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export function secureArt(value: unknown): string {
    if (typeof value !== "string" || !value || value.length > 600) return "";
    try {
        const url = new URL(value);
        return url.protocol === "https:" ? url.href : "";
    } catch {
        return "";
    }
}

export function isTrackId(value: unknown): value is string {
    return typeof value === "string" && /^[A-Za-z0-9]{1,64}$/.test(value);
}

function spotifyArt(item: Record<string, unknown>): string {
    const album = record(item.album);
    if (!album || !Array.isArray(album.images)) return "";
    for (const image of album.images) {
        const entry = record(image);
        const art = secureArt(entry?.url);
        if (art) return art;
    }
    return "";
}

function spotifyTrackCore(item: unknown): TrackCore | null {
    const data = record(item);
    if (!data || data.type !== "track" || data.is_local === true || !isTrackId(data.id))
        return null;
    const song = text(data.name, 300);
    if (!song) return null;
    const artists = Array.isArray(data.artists)
        ? data.artists.map((artist) => text(record(artist)?.name, 200)).filter(Boolean)
        : [];
    return {
        id: data.id,
        song,
        artist: artists.join(", ").slice(0, 300),
        art: spotifyArt(data),
    };
}

export function parseSpotifyPlayback(payload: unknown, observedAt: number): PlaybackEvent | null {
    if (payload === null) return { kind: "inactive", observedAt };
    const data = record(payload);
    if (!data || typeof data.is_playing !== "boolean") return null;
    const type = data.currently_playing_type;
    if (type !== undefined && type !== null && type !== "track") {
        return { kind: "inactive", observedAt };
    }
    if (data.item === null || data.item === undefined) return { kind: "inactive", observedAt };
    const track = spotifyTrackCore(data.item);
    if (!track) return { kind: "inactive", observedAt };
    const progressMs =
        typeof data.progress_ms === "number" &&
        Number.isFinite(data.progress_ms) &&
        data.progress_ms >= 0
            ? data.progress_ms
            : null;
    return {
        kind: data.is_playing ? "playing" : "paused",
        track,
        progressMs,
        observedAt,
    };
}

export function parseSpotifyHistory(payload: unknown): HistoryPage | null {
    const data = record(payload);
    if (!data || !Array.isArray(data.items)) return null;
    const events: HistoryEvent[] = [];
    let latestPlayedAt: number | null = null;
    for (const raw of data.items) {
        const item = record(raw);
        if (!item) continue;
        const playedAt =
            typeof item.played_at === "string" ? Date.parse(item.played_at) : Number.NaN;
        if (!Number.isFinite(playedAt) || playedAt <= 0) continue;
        if (latestPlayedAt === null || playedAt > latestPlayedAt) latestPlayedAt = playedAt;
        const track = spotifyTrackCore(item.track);
        if (!track) continue;
        events.push({
            track,
            eventAt: playedAt,
            eventKey: `${track.id}:${playedAt}`,
        });
    }
    return { events, latestPlayedAt, items: data.items.length };
}

export function parseLanyardObservation(
    payload: unknown,
    observedAt: number,
): LanyardObservation | null {
    const data = record(payload);
    if (!data || data.success !== true) return null;
    const presence = record(data.data);
    if (!presence) return null;
    if (presence.listening_to_spotify !== true) return { kind: "inactive", observedAt };
    const spotify = record(presence.spotify);
    if (!spotify || !isTrackId(spotify.track_id)) return { kind: "inactive", observedAt };
    const song = text(spotify.song, 300);
    if (!song) return { kind: "inactive", observedAt };
    const timestamps = record(spotify.timestamps);
    let eventAt = observedAt;
    if (
        typeof timestamps?.start === "number" &&
        Number.isFinite(timestamps.start) &&
        timestamps.start > 0
    ) {
        eventAt = timestamps.start < 1_000_000_000_000 ? timestamps.start * 1000 : timestamps.start;
    }
    return {
        kind: "playing",
        track: {
            id: spotify.track_id,
            song,
            artist: text(spotify.artist, 300),
            art: secureArt(spotify.album_art_url),
        },
        eventAt,
        observedAt,
    };
}

function legacyOne(value: unknown): TrackSnapshot | null {
    const data = record(value);
    if (!data || !isTrackId(data.id)) return null;
    const song = text(data.song, 300);
    const t = typeof data.t === "number" && Number.isFinite(data.t) && data.t > 0 ? data.t : null;
    if (!song || t === null) return null;
    return {
        id: data.id,
        song,
        artist: text(data.artist, 300),
        art: secureArt(data.art),
        t,
        observedAt: t,
        source: "legacy",
        timeBasis: "legacy",
    };
}

export function legacyTrack(live: unknown, last: unknown): TrackSnapshot | null {
    const candidates = [legacyOne(live), legacyOne(last)].filter(
        (item): item is TrackSnapshot => item !== null,
    );
    if (!candidates.length) return null;
    return candidates.reduce((best, item) => (item.t > best.t ? item : best));
}

export function publicSnapshot(state: StoredState, now: number): PublicTrack {
    const track = state.track;
    if (!track) return { live: false };
    const live =
        state.phase === "playing" &&
        state.liveConfirmedAt !== null &&
        now - state.liveConfirmedAt <= LIVE_FRESHNESS_MS;
    return {
        song: track.song,
        artist: track.artist,
        art: track.art,
        id: track.id,
        t: track.t,
        live,
    };
}
