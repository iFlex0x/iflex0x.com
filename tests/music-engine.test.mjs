import assert from "node:assert/strict";
import { test } from "node:test";
import { ListeningService } from "../workers/music/src/engine.ts";
import {
    HISTORY_OVERLAP_MS,
    LIVE_FRESHNESS_MS,
    MAX_SEEN_EVENTS,
    REFRESH_MIN_MS,
} from "../workers/music/src/state.ts";

const credentials = {
    SPOTIFY_CLIENT_ID: "client-id",
    SPOTIFY_CLIENT_SECRET: "client-secret",
    SPOTIFY_REFRESH_TOKEN: "refresh-token",
};

function memoryStorage() {
    const values = new Map();
    const writes = [];
    let alarm = null;
    return {
        writes,
        async get(key) {
            return values.has(key) ? structuredClone(values.get(key)) : undefined;
        },
        async put(key, value) {
            writes.push(key);
            values.set(key, structuredClone(value));
        },
        async getAlarm() {
            return alarm;
        },
        async setAlarm(at) {
            alarm = at;
        },
        async deleteAlarm() {
            alarm = null;
        },
        value(key) {
            return values.get(key);
        },
    };
}

function memoryKv(initial = {}) {
    const values = new Map(Object.entries(initial));
    const puts = [];
    const gets = [];
    return {
        puts,
        gets,
        async get(key) {
            gets.push(key);
            if (!values.has(key)) return null;
            return structuredClone(values.get(key));
        },
        async put(key, value) {
            puts.push(key);
            values.set(key, JSON.parse(value));
        },
        value(key) {
            return values.get(key);
        },
    };
}

function trackItem(id, title = id) {
    return {
        id,
        name: title,
        type: "track",
        artists: [{ name: `Artist ${id}` }],
        album: { images: [{ url: `https://example.org/${id}.jpg` }] },
    };
}

function historyItem(id, playedAt) {
    return {
        played_at: new Date(playedAt).toISOString(),
        track: trackItem(id),
    };
}

function playbackBody(id, playing, progressMs = 1000) {
    return {
        is_playing: playing,
        progress_ms: progressMs,
        currently_playing_type: "track",
        item: trackItem(id),
    };
}

function json(body, status = 200, headers = {}) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json", ...headers },
    });
}

function spotifyMock() {
    const state = {
        tokenCalls: [],
        playbackCalls: 0,
        historyCalls: [],
        playback: null,
        history: [],
        playbackStatus: 200,
        playbackRetryAfter: null,
        historyStatus: 200,
        historyRetryAfter: null,
        tokenStatus: 200,
        tokenError: null,
        tokenExpiresIn: 3600,
        rotateTo: null,
        tokenValue: "access-1",
    };
    async function fetchImpl(input, init = {}) {
        const url = new URL(typeof input === "string" ? input : input.url);
        if (url.href.startsWith("https://accounts.spotify.com/api/token")) {
            state.tokenCalls.push({
                body: String(init.body),
                authorization: new Headers(init.headers).get("authorization"),
            });
            if (state.tokenStatus !== 200) {
                return json(state.tokenError ?? { error: "server_error" }, state.tokenStatus);
            }
            const response = {
                access_token: state.tokenValue,
                token_type: "Bearer",
                expires_in: state.tokenExpiresIn,
            };
            if (state.rotateTo) {
                response.refresh_token = state.rotateTo;
                state.rotateTo = null;
            }
            return json(response);
        }
        const auth = new Headers(init.headers).get("authorization");
        if (!auth?.startsWith("Bearer ")) return json({ error: "unauthorized" }, 401);
        if (url.pathname === "/v1/me/player") {
            state.playbackCalls++;
            if (state.playbackStatus !== 200) {
                return json(
                    { error: "playback" },
                    state.playbackStatus,
                    state.playbackRetryAfter ? { "retry-after": state.playbackRetryAfter } : {},
                );
            }
            if (state.playback === null) return new Response(null, { status: 204 });
            return json(state.playback);
        }
        if (url.pathname === "/v1/me/player/recently-played") {
            state.historyCalls.push({
                after: url.searchParams.get("after"),
                limit: url.searchParams.get("limit"),
                auth,
            });
            if (state.historyStatus !== 200) {
                return json(
                    { error: "history" },
                    state.historyStatus,
                    state.historyRetryAfter ? { "retry-after": state.historyRetryAfter } : {},
                );
            }
            const after = url.searchParams.get("after");
            const items =
                after === null
                    ? state.history
                    : state.history.filter((item) => Date.parse(item.played_at) > Number(after));
            return json({ items });
        }
        throw new Error(`unexpected URL ${url.href}`);
    }
    return { state, fetchImpl };
}

function setup({
    storage = memoryStorage(),
    kv = memoryKv(),
    now = 1_000_000,
    fetchImpl,
    env,
} = {}) {
    const getNow = typeof now === "function" ? now : () => now;
    const clock = {
        now: getNow,
    };
    const logs = [];
    const service = new ListeningService(
        storage,
        { Z_LISTEN: kv, ...(env === undefined ? credentials : env) },
        {
            now: getNow,
            fetch: fetchImpl,
            random: () => 0.5,
            log: (entry) => logs.push(entry),
        },
    );
    return { service, storage, kv, clock, logs };
}

test("visible playback transitions stay in sync without inventing timestamps", async () => {
    const storage = memoryStorage();
    const kv = memoryKv();
    let clock = 1_000_000;
    const spotify = spotifyMock();
    const { service, logs } = setup({
        storage,
        kv,
        now: () => clock,
        fetchImpl: spotify.fetchImpl,
    });
    const snapshot = () => service.getSnapshot();

    spotify.state.playback = playbackBody("A", true, 2000);
    spotify.state.history = [historyItem("A", clock - 5000)];
    let track = await snapshot();
    assert.deepEqual(track, {
        song: "A",
        artist: "Artist A",
        art: "https://example.org/A.jpg",
        id: "A",
        t: clock - 5000,
        live: true,
    });
    assert.ok(!("phase" in track) && !("status" in track));

    const callsAtA = spotify.state.playbackCalls;
    clock += 5000;
    spotify.state.playback = playbackBody("B", true, 500);
    spotify.state.history = [historyItem("B", clock - 1000), historyItem("A", clock - 6000)];
    track = await snapshot();
    assert.equal(track.id, "B");
    assert.equal(track.t, clock - 1000);
    assert.equal(track.live, true);
    assert.equal(track.art, "https://example.org/B.jpg");
    assert.ok(spotify.state.playbackCalls > callsAtA);

    clock += 5000;
    spotify.state.playback = playbackBody("B", false, 1000);
    track = await snapshot();
    assert.equal(track.id, "B");
    assert.equal(track.t, clock - 6000);
    assert.equal(track.live, false);

    clock += 5000;
    spotify.state.playback = playbackBody("B", true, 1500);
    track = await snapshot();
    assert.equal(track.id, "B");
    assert.equal(track.t, clock - 11000);
    assert.equal(track.live, true);

    clock += 5000;
    spotify.state.playback = null;
    track = await snapshot();
    assert.equal(track.id, "B");
    assert.equal(track.t, clock - 16000);
    assert.equal(track.live, false);

    assert.ok(storage.writes.length < 20, "storage writes are not unconditional on every poll");
    for (const entry of logs) {
        const text = JSON.stringify(entry);
        for (const secret of ["client-secret", "refresh-token", "access-1"]) {
            assert.ok(!text.includes(secret));
        }
        assert.ok(!("song" in entry) && !("artist" in entry) && !("art" in entry));
    }
});

test("zero visitors still collect several songs, stop, and serve the latest track on the first visit", async () => {
    const storage = memoryStorage();
    const kv = memoryKv();
    let clock = 5_000_000;
    const spotify = spotifyMock();
    const { service } = setup({
        storage,
        kv,
        now: () => clock,
        fetchImpl: spotify.fetchImpl,
    });
    spotify.state.playback = null;
    spotify.state.history = [];

    // Collector-only cycles. No public getSnapshot() calls happen here.
    await service.tick();
    const baselinePlayback = spotify.state.playbackCalls;

    clock += 10_000;
    spotify.state.playback = playbackBody("C", true, 1000);
    spotify.state.history = [historyItem("C", clock - 1000)];
    await service.tick();

    clock += 10_000;
    spotify.state.playback = playbackBody("D", true, 1000);
    spotify.state.history = [historyItem("D", clock - 1000), historyItem("C", clock - 11_000)];
    await service.tick();

    clock += 10_000;
    spotify.state.playback = playbackBody("E", true, 1000);
    spotify.state.history = [
        historyItem("E", clock - 1000),
        historyItem("D", clock - 11_000),
        historyItem("C", clock - 21_000),
    ];
    await service.tick();

    clock += 10_000;
    spotify.state.playback = null;
    await service.tick();

    const expectedT = clock - 11_000;
    const persisted = storage.value("state");
    assert.equal(persisted.track.id, "E");
    assert.equal(persisted.track.t, expectedT);
    assert.equal(persisted.phase, "stopped");
    assert.equal(persisted.lastSyncAt, clock);
    assert.ok(spotify.state.playbackCalls >= baselinePlayback + 4);

    // The first later visit is within the coalescing window: no provider fetch is needed.
    clock += 1000;
    const beforeVisit = spotify.state.playbackCalls;
    const firstVisit = await service.getSnapshot();
    assert.deepEqual(firstVisit, {
        song: "E",
        artist: "Artist E",
        art: "https://example.org/E.jpg",
        id: "E",
        t: expectedT,
        live: false,
    });
    assert.equal(spotify.state.playbackCalls, beforeVisit);

    // Even a fresh process with a failing provider still serves the persisted collector result.
    const restartedFetch = async () => {
        throw new Error("provider unavailable");
    };
    const restarted = setup({
        storage,
        kv,
        now: clock + 100,
        fetchImpl: restartedFetch,
    }).service;
    assert.deepEqual(await restarted.getSnapshot(), firstVisit);
    assert.equal(storage.value("state").track.id, "E");
    assert.equal(storage.value("state").track.t, expectedT);
});

test("history uses an overlap cursor, deduplicates repeats and never replaces a newer track with older history", async () => {
    const storage = memoryStorage();
    const kv = memoryKv();
    let clock = 2_000_000;
    const spotify = spotifyMock();
    const { service } = setup({
        storage,
        kv,
        now: () => clock,
        fetchImpl: spotify.fetchImpl,
    });

    const firstAt = clock - 1000;
    spotify.state.history = [historyItem("A", firstAt)];
    let track = await service.getSnapshot();
    assert.equal(track.id, "A");
    assert.equal(track.t, firstAt);
    assert.equal(track.live, false);

    clock += 5000;
    spotify.state.history = [historyItem("A", firstAt), historyItem("OLD", firstAt - 3000)];
    track = await service.getSnapshot();
    assert.equal(track.id, "A");
    assert.equal(track.t, firstAt);
    const afterFirst = Number(spotify.state.historyCalls.at(-1).after);
    assert.equal(afterFirst, firstAt - HISTORY_OVERLAP_MS);

    const repeatAt = clock - 4000;
    clock += 5000;
    spotify.state.history = [
        historyItem("A", repeatAt),
        historyItem("A", firstAt),
        historyItem("OLD", firstAt - 3000),
    ];
    track = await service.getSnapshot();
    assert.equal(track.id, "A");
    assert.equal(track.t, repeatAt, "a repeated play of one track advances its event time");

    clock += 5000;
    spotify.state.history = [
        historyItem("OLD", repeatAt - 3000),
        historyItem("A", repeatAt),
        historyItem("OLD", firstAt - 3000),
    ];
    track = await service.getSnapshot();
    assert.equal(track.id, "A");
    assert.equal(track.t, repeatAt, "an older history record cannot replace a newer track");

    clock += 5000;
    const bAt = clock - 1000;
    spotify.state.history = [
        historyItem("B", bAt),
        historyItem("A", repeatAt),
        historyItem("OLD", firstAt - 3000),
    ];
    track = await service.getSnapshot();
    assert.equal(track.id, "B");
    assert.equal(track.t, bAt);
    assert.ok(Number(spotify.state.historyCalls.at(-1).after) >= 0);
});

test("history paging is bounded and seen events stay bounded", async () => {
    const storage = memoryStorage();
    const kv = memoryKv();
    const now = 3_000_000;
    const calls = [];
    const events = Array.from({ length: 80 }, (_, index) =>
        historyItem(`T${index}`, 2_500_000 + index * 1000),
    );
    const fetchImpl = async (input) => {
        const url = new URL(typeof input === "string" ? input : input.url);
        if (url.hostname === "accounts.spotify.com") {
            return json({ access_token: "token", expires_in: 3600, token_type: "Bearer" });
        }
        if (url.pathname === "/v1/me/player") return new Response(null, { status: 204 });
        if (url.pathname === "/v1/me/player/recently-played") {
            calls.push(url.searchParams.get("after"));
            const after = Number(url.searchParams.get("after") ?? 0);
            const remaining = events.filter((item) => Date.parse(item.played_at) > after);
            return json({ items: remaining.slice(0, 50) });
        }
        throw new Error(url.href);
    };
    const { service } = setup({ storage, kv, now, fetchImpl });
    const track = await service.getSnapshot();
    assert.equal(track.id, "T79");
    assert.equal(track.t, 2_579_000);
    assert.ok(calls.length <= 4);

    const big = [];
    for (let i = 0; i < 230; i++) {
        big.push({
            played_at: new Date(4_000_000 + i * 1000).toISOString(),
            track: { ...trackItem(`B${i}`), id: `B${i}` },
        });
    }
    const historyFetch = async (input) => {
        const url = new URL(typeof input === "string" ? input : input.url);
        if (url.hostname === "accounts.spotify.com") {
            return json({ access_token: "token", expires_in: 3600, token_type: "Bearer" });
        }
        if (url.pathname === "/v1/me/player") return new Response(null, { status: 204 });
        if (url.pathname === "/v1/me/player/recently-played") {
            return json({ items: url.searchParams.get("after") ? [] : big });
        }
        throw new Error(url.href);
    };
    const secondStorage = memoryStorage();
    const { service: second } = setup({
        storage: secondStorage,
        kv: memoryKv(),
        now: 4_500_000,
        fetchImpl: historyFetch,
    });
    const latest = await second.getSnapshot();
    assert.equal(latest.id, "B229");
    assert.ok(secondStorage.value("state").seenEvents.length <= MAX_SEEN_EVENTS);
});

test("paused new tracks use progress for an estimated timestamp and resume without resetting it", async () => {
    const storage = memoryStorage();
    const kv = memoryKv();
    let clock = 4_000_000;
    const spotify = spotifyMock();
    const { service } = setup({
        storage,
        kv,
        now: () => clock,
        fetchImpl: spotify.fetchImpl,
    });
    spotify.state.playback = playbackBody("P", false, 120_000);
    let track = await service.getSnapshot();
    assert.equal(track.id, "P");
    assert.equal(track.t, clock - 120_000);
    assert.equal(track.live, false);
    assert.equal(storage.value("state").track.timeBasis, "estimated");

    clock += 5000;
    spotify.state.playback = playbackBody("P", true, 120_500);
    track = await service.getSnapshot();
    assert.equal(track.live, true);
    assert.equal(track.t, clock - 125_000);

    clock += 5000;
    spotify.state.playback = {
        is_playing: true,
        currently_playing_type: "episode",
        item: { ...trackItem("podcast"), type: "episode" },
    };
    track = await service.getSnapshot();
    assert.equal(track.id, "P");
    assert.equal(track.live, false);
    assert.equal(storage.value("state").phase, "stopped");

    clock += 5000;
    spotify.state.playback = {
        is_playing: true,
        item: {
            ...trackItem("nocover"),
            artists: [],
            album: { images: [{ url: "http://insecure.example/cover.jpg" }] },
        },
    };
    track = await service.getSnapshot();
    assert.equal(track.id, "nocover");
    assert.equal(track.artist, "");
    assert.equal(track.art, "");
    assert.equal(track.live, true);
});

test("429 and provider outages retain tracks, respect Retry-After, and expire live state honestly", async () => {
    const storage = memoryStorage();
    const kv = memoryKv();
    let clock = 5_000_000;
    const spotify = spotifyMock();
    const { service } = setup({
        storage,
        kv,
        now: () => clock,
        fetchImpl: spotify.fetchImpl,
    });
    spotify.state.playback = playbackBody("A", true, 1000);
    spotify.state.history = [historyItem("A", clock - 1000)];
    const live = await service.getSnapshot();
    assert.equal(live.live, true);
    assert.equal(live.t, clock - 1000);

    clock += 5000;
    spotify.state.playbackStatus = 429;
    spotify.state.playbackRetryAfter = "12";
    let track = await service.getSnapshot();
    assert.equal(track.live, true, "still within freshness at confirmation + 5s");
    assert.equal(track.t, clock - 6000);
    let state = storage.value("state");
    assert.equal(state.status, "rate_limited");
    assert.equal(state.retryAfter, clock + 12_000);

    const callsAfter429 = spotify.state.playbackCalls;
    clock += 10_000;
    track = await service.getSnapshot();
    assert.equal(track.live, true, "freshness is 35s; 15s is still fresh");
    assert.equal(spotify.state.playbackCalls, callsAfter429, "Retry-After blocks calls");

    clock += 5_000;
    spotify.state.playbackStatus = 200;
    spotify.state.playbackRetryAfter = null;
    track = await service.getSnapshot();
    assert.equal(track.live, true);
    assert.ok(spotify.state.playbackCalls > callsAfter429);

    clock += 5000;
    const failingFetch = async () => {
        throw new Error("timeout");
    };
    const outage = setup({
        storage,
        kv,
        now: () => clock,
        env: credentials,
        fetchImpl: failingFetch,
    }).service;
    // Keep the same storage but use a service with a failing provider.
    track = await outage.getSnapshot();
    assert.equal(track.id, "A");
    assert.equal(track.t, clock - 26_000);
    assert.equal(track.live, true, "short outage keeps the last confirmed live state briefly");
    assert.equal(storage.value("state").status, "error");
    assert.ok(storage.value("state").retryAfter > clock);

    // Advance past the freshness window with a provider that stays down.
    const far = clock + LIVE_FRESHNESS_MS + 60_000;
    const deeper = setup({
        storage,
        kv,
        now: far,
        env: credentials,
        fetchImpl: failingFetch,
    }).service;
    track = await deeper.getSnapshot();
    assert.equal(track.id, "A");
    assert.equal(track.t, clock - 26_000);
    assert.equal(track.live, false, "stale live state expires after a bounded window");

    const healthy = setup({
        storage,
        kv,
        now: far + 120_000,
        env: credentials,
        fetchImpl: spotify.fetchImpl,
    }).service;
    spotify.state.playback = playbackBody("A", true, 100_000);
    spotify.state.history = [historyItem("A", 4_999_000)];
    track = await healthy.getSnapshot();
    assert.equal(track.live, true);
    assert.equal(track.t, 4_999_000, "recovery does not reset the track timestamp");
});

test("token refresh is single-flight, rotates refresh tokens safely and stops on invalid_grant", async () => {
    const storage = memoryStorage();
    const kv = memoryKv();
    let clock = 6_000_000;
    const spotify = spotifyMock();
    const { service, logs } = setup({
        storage,
        kv,
        now: () => clock,
        fetchImpl: spotify.fetchImpl,
    });
    spotify.state.tokenExpiresIn = 30;
    spotify.state.rotateTo = "rotated-1";
    spotify.state.playback = playbackBody("A", true, 1000);
    spotify.state.history = [historyItem("A", clock - 1000)];
    await service.getSnapshot();
    assert.equal(spotify.state.tokenCalls.length, 1);
    assert.equal(storage.value("auth").refreshToken, "rotated-1");
    const persisted = JSON.stringify(storage.value("state"));
    assert.ok(!persisted.includes("rotated-1"));
    assert.ok(!persisted.includes("access-1"));
    assert.ok(!JSON.stringify(logs).includes("rotated-1"));

    clock += 61_000;
    spotify.state.tokenValue = "access-2";
    spotify.state.rotateTo = "rotated-2";
    spotify.state.tokenExpiresIn = 3600;
    const next = await service.getSnapshot();
    assert.equal(next.live, true);
    assert.equal(spotify.state.tokenCalls.length, 2);
    assert.match(spotify.state.tokenCalls[1].body, /refresh_token=rotated-1/);
    assert.equal(storage.value("auth").refreshToken, "rotated-2");
    assert.equal(spotify.state.historyCalls.at(-1).auth, "Bearer access-2");

    // Simulate invalid refresh token on expiry.
    const clock2 = clock + 4_000_000;
    const invalidFetch = async (input) => {
        const url = new URL(typeof input === "string" ? input : input.url);
        if (url.hostname === "accounts.spotify.com") {
            return json({ error: "invalid_grant" }, 400);
        }
        throw new Error("should not reach API after revocation");
    };
    const revoked = setup({
        storage,
        kv,
        now: clock2,
        env: credentials,
        fetchImpl: invalidFetch,
    }).service;
    const revokedSnapshot = await revoked.getSnapshot();
    assert.equal(revokedSnapshot.id, "A");
    assert.equal(revokedSnapshot.t, 5_999_000);
    assert.equal(revokedSnapshot.live, false);
    assert.equal(storage.value("state").status, "revoked");
    assert.equal(await storage.getAlarm(), null);
    const callsBefore = JSON.stringify(storage.value("state"));
    // Same revoked credentials must not loop against the token endpoint.
    const revokedAgain = setup({
        storage,
        kv,
        now: clock2 + 1000,
        env: credentials,
        fetchImpl: async () => {
            throw new Error("revoked must not retry");
        },
    }).service;
    await revokedAgain.getSnapshot();
    assert.equal(JSON.stringify(storage.value("state").status), JSON.stringify("revoked"));
    assert.equal(callsBefore.includes('"status":"revoked"'), true);

    // Replacing the refresh token secret clears the revoked flag and resumes.
    const newCreds = { ...credentials, SPOTIFY_REFRESH_TOKEN: "new-refresh-token" };
    const recoveredFetch = async (input) => {
        const url = new URL(typeof input === "string" ? input : input.url);
        if (url.hostname === "accounts.spotify.com") {
            return json({ access_token: "access-3", expires_in: 3600, token_type: "Bearer" });
        }
        if (url.pathname === "/v1/me/player") return json(playbackBody("A", false, 100));
        if (url.pathname === "/v1/me/player/recently-played") return json({ items: [] });
        throw new Error(url.href);
    };
    const recovered = setup({
        storage,
        kv,
        now: clock2 + 5000,
        env: newCreds,
        fetchImpl: recoveredFetch,
    }).service;
    const afterRecovery = await recovered.getSnapshot();
    assert.equal(afterRecovery.id, "A");
    assert.equal(storage.value("state").status, "ok");
});

test("concurrent visitors share one upstream refresh and repeated polls do not hammer the provider", async () => {
    const storage = memoryStorage();
    const kv = memoryKv();
    let clock = 7_000_000;
    const spotify = spotifyMock();
    let release;
    const gate = new Promise((resolve) => {
        release = resolve;
    });
    let gated = true;
    const fetchImpl = async (input, init) => {
        if (gated) await gate;
        return spotify.fetchImpl(input, init);
    };
    const { service } = setup({ storage, kv, now: () => clock, fetchImpl });
    spotify.state.playback = playbackBody("A", true, 1000);
    spotify.state.history = [historyItem("A", clock - 1000)];

    const requests = [service.getSnapshot(), service.getSnapshot(), service.getSnapshot()];
    await new Promise((resolve) => setTimeout(resolve, 0));
    release();
    const results = await Promise.all(requests);
    assert.equal(spotify.state.tokenCalls.length, 1);
    assert.equal(spotify.state.playbackCalls, 1);
    assert.equal(spotify.state.historyCalls.length, 1);
    assert.ok(results.every((result) => result.id === "A" && result.live === true));

    gated = false;
    clock += REFRESH_MIN_MS - 1;
    await service.getSnapshot();
    assert.equal(spotify.state.playbackCalls, 1);
    assert.equal(spotify.state.tokenCalls.length, 1);

    clock += 2;
    await Promise.all([service.getSnapshot(), service.getSnapshot()]);
    assert.equal(spotify.state.playbackCalls, 2);
    assert.equal(spotify.state.tokenCalls.length, 1);
    assert.equal(spotify.state.historyCalls.length, 2);
});

test("legacy KV migration, KV display snapshots and storage writes stay bounded", async () => {
    const legacyLive = {
        song: "Older",
        artist: "Old",
        art: "https://example.org/old.jpg",
        id: "older",
        t: 800_000,
        internal: "private",
    };
    const legacyLast = {
        song: "Legacy",
        artist: "Artist",
        art: "https://example.org/legacy.jpg",
        id: "legacy",
        t: 900_000,
    };
    const initialKv = { live: structuredClone(legacyLive), last: structuredClone(legacyLast) };
    const storage = memoryStorage();
    const kv = memoryKv(initialKv);
    const failingFetch = async () => {
        throw new Error("offline");
    };
    const legacy = setup({
        storage,
        kv,
        now: 8_000_000,
        env: {},
        fetchImpl: failingFetch,
    }).service;
    const legacySnapshot = await legacy.getSnapshot();
    assert.deepEqual(legacySnapshot, {
        song: "Legacy",
        artist: "Artist",
        art: "https://example.org/legacy.jpg",
        id: "legacy",
        t: 900_000,
        live: false,
    });
    assert.deepEqual(kv.value("live"), legacyLive);
    assert.deepEqual(kv.value("last"), legacyLast);
    assert.equal(storage.value("state").track.source, "legacy");

    const throttledStorage = memoryStorage();
    const throttledKv = memoryKv();
    let clock = 9_000_000;
    const spotify = spotifyMock();
    const { service } = setup({
        storage: throttledStorage,
        kv: throttledKv,
        now: () => clock,
        fetchImpl: spotify.fetchImpl,
    });
    spotify.state.playback = playbackBody("A", true, 1000);
    spotify.state.history = [historyItem("A", clock - 1000)];
    await service.getSnapshot();
    const putsAfterFirst = throttledStorage.writes.length;
    const kvPutsAfterFirst = throttledKv.puts.length;
    assert.equal(kvPutsAfterFirst, 1);
    assert.equal(throttledKv.puts[0], "display");
    const display = throttledKv.value("display");
    assert.equal(display.id, "A");
    assert.equal(display.live, true);
    assert.equal(display.eventAt, clock - 1000);
    assert.ok(!JSON.stringify(display).includes("access"));
    assert.ok(!JSON.stringify(display).includes("client"));

    await service.getSnapshot();
    assert.equal(throttledStorage.writes.length, putsAfterFirst);
    assert.equal(throttledKv.puts.length, kvPutsAfterFirst);

    clock += 5000;
    await service.getSnapshot();
    assert.equal(
        throttledStorage.writes.length,
        putsAfterFirst,
        "no write while live confirmations only advance",
    );
    assert.equal(throttledKv.puts.length, kvPutsAfterFirst);

    clock += 60_000;
    await service.getSnapshot();
    assert.equal(
        throttledStorage.writes.length,
        putsAfterFirst + 1,
        "heartbeat persistence is throttled",
    );
    assert.equal(throttledKv.puts.length, kvPutsAfterFirst);

    clock += 5000;
    spotify.state.playback = playbackBody("B", true, 100);
    spotify.state.history = [historyItem("B", clock - 500), historyItem("A", clock - 66_000)];
    await service.getSnapshot();
    assert.equal(throttledKv.puts.length, kvPutsAfterFirst + 1);
    assert.equal(throttledKv.value("display").id, "B");
});

test("Lanyard is the zero-visitor fallback when Spotify has no credentials", async () => {
    const storage = memoryStorage();
    const kv = memoryKv();
    const base = 1_790_000_000_000;
    let clock = base;
    const lanyardCalls = [];
    let payload = {
        success: true,
        data: {
            listening_to_spotify: true,
            spotify: {
                song: "A",
                artist: "Artist A",
                album_art_url: "https://example.org/a.jpg",
                track_id: "A",
                timestamps: { start: base - 10_000 },
            },
        },
    };
    const fetchImpl = async (input) => {
        const url = new URL(typeof input === "string" ? input : input.url);
        lanyardCalls.push(url.href);
        if (payload instanceof Response) return payload;
        return json(payload);
    };
    const { service } = setup({ storage, kv, now: () => clock, env: {}, fetchImpl });
    let track = await service.getSnapshot();
    assert.deepEqual(track, {
        song: "A",
        artist: "Artist A",
        art: "https://example.org/a.jpg",
        id: "A",
        t: base - 10_000,
        live: true,
    });
    assert.match(lanyardCalls[0], /api\.lanyard\.rest\/v1\/users\/1007939118925361212/);
    assert.equal(storage.value("state").provider, "lanyard");
    const alarm = await storage.getAlarm();
    assert.ok(alarm !== null && alarm <= clock + 15_000);

    clock += 5000;
    track = await service.tick();
    assert.equal(
        track.t,
        base - 10_000,
        "the provider start timestamp is not reset on confirmation",
    );
    assert.equal(track.live, true);

    clock += 5000;
    payload = {
        success: true,
        data: {
            listening_to_spotify: true,
            spotify: {
                song: "B",
                artist: "Artist B",
                album_art_url: "",
                track_id: "B",
                timestamps: { start: base + 5000 },
            },
        },
    };
    await service.tick();
    track = await service.getSnapshot();
    assert.equal(track.id, "B");
    assert.equal(track.t, base + 5000);
    assert.equal(track.art, "");
    assert.equal(track.live, true);

    clock += 5000;
    payload = { success: true, data: { listening_to_spotify: false } };
    await service.tick();
    track = await service.getSnapshot();
    assert.equal(track.id, "B");
    assert.equal(track.t, base + 5000);
    assert.equal(track.live, false);
});
