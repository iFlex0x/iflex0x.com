import assert from "node:assert/strict";
import { test } from "node:test";
import {
    LIVE_FRESHNESS_MS,
    legacyTrack,
    parseLanyardObservation,
    parseSpotifyHistory,
    parseSpotifyPlayback,
    publicSnapshot,
} from "../workers/music/src/state.ts";

const base = {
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

const spotifyTrack = {
    id: "abc123",
    name: "Song",
    type: "track",
    artists: [{ name: "Artist" }],
    album: { images: [{ url: "https://example.org/art.jpg" }, { url: "http://bad" }] },
};

test("publicSnapshot exposes only display fields and expires stale live state", () => {
    const state = {
        ...base,
        phase: "playing",
        liveConfirmedAt: 1_000_000,
        track: {
            song: "Song",
            artist: "Artist",
            art: "https://example.org/art.jpg",
            id: "abc123",
            t: 990_000,
            observedAt: 995_000,
            source: "spotify",
            timeBasis: "played_at",
        },
        lastSyncAt: 1_000_000,
        retryAfter: 1_000_500,
        historyCursor: 5,
        seenEvents: ["abc123:990000"],
        provider: "spotify",
        envFingerprint: "fingerprint",
    };

    assert.deepEqual(publicSnapshot(state, 1_000_001), {
        song: "Song",
        artist: "Artist",
        art: "https://example.org/art.jpg",
        id: "abc123",
        t: 990_000,
        live: true,
    });
    assert.deepEqual(publicSnapshot(state, 1_000_000 + LIVE_FRESHNESS_MS), {
        song: "Song",
        artist: "Artist",
        art: "https://example.org/art.jpg",
        id: "abc123",
        t: 990_000,
        live: true,
    });
    assert.deepEqual(publicSnapshot(state, 1_000_001 + LIVE_FRESHNESS_MS), {
        song: "Song",
        artist: "Artist",
        art: "https://example.org/art.jpg",
        id: "abc123",
        t: 990_000,
        live: false,
    });
    assert.deepEqual(publicSnapshot({ ...base, phase: "paused" }, 1_000_000), { live: false });
});

test("Spotify playback parser handles playing, paused, inactive, unsupported and bad artwork", () => {
    const playing = parseSpotifyPlayback(
        {
            is_playing: true,
            progress_ms: 5000,
            currently_playing_type: "track",
            item: spotifyTrack,
        },
        1_000_000,
    );
    assert.deepEqual(playing, {
        kind: "playing",
        observedAt: 1_000_000,
        progressMs: 5000,
        track: {
            id: "abc123",
            song: "Song",
            artist: "Artist",
            art: "https://example.org/art.jpg",
        },
    });

    const paused = parseSpotifyPlayback(
        { is_playing: false, currently_playing_type: "track", item: spotifyTrack },
        1_000_000,
    );
    assert.equal(paused.kind, "paused");
    assert.equal(paused.progressMs, null);

    assert.deepEqual(parseSpotifyPlayback(null, 1_000_000), {
        kind: "inactive",
        observedAt: 1_000_000,
    });
    assert.deepEqual(
        parseSpotifyPlayback({ is_playing: true, item: null, currently_playing_type: "ad" }, 12),
        { kind: "inactive", observedAt: 12 },
    );
    assert.deepEqual(
        parseSpotifyPlayback(
            {
                is_playing: true,
                item: spotifyTrack,
                currently_playing_type: "episode",
            },
            12,
        ),
        { kind: "inactive", observedAt: 12 },
    );
    assert.equal(
        parseSpotifyPlayback({ is_playing: "yes", item: spotifyTrack }, 12),
        null,
        "malformed payloads are errors, not confirmed inactivity",
    );

    const bare = parseSpotifyPlayback(
        {
            is_playing: true,
            item: {
                ...spotifyTrack,
                artists: [],
                album: { images: [{ url: "http://insecure.example/a.jpg" }] },
            },
        },
        20,
    );
    assert.equal(bare.kind, "playing");
    assert.equal(bare.track.artist, "");
    assert.equal(bare.track.art, "");
    assert.equal(bare.progressMs, null);

    assert.equal(
        parseSpotifyPlayback(
            { is_playing: true, item: { ...spotifyTrack, id: "not a spotify id!" } },
            12,
        ).kind,
        "inactive",
    );
    assert.equal(
        parseSpotifyPlayback({ is_playing: true, item: { ...spotifyTrack, is_local: true } }, 12)
            .kind,
        "inactive",
    );
});

test("Spotify history parser validates times, filters unsupported items and keeps latest cursor", () => {
    const parsed = parseSpotifyHistory({
        items: [
            {
                played_at: "2026-12-26T10:00:00.000Z",
                track: { ...spotifyTrack, id: "newer", name: "Newer" },
            },
            {
                played_at: "2026-12-26T09:59:00Z",
                track: { ...spotifyTrack, type: "episode", id: "podcast" },
            },
            {
                played_at: "not a date",
                track: { ...spotifyTrack, id: "badtime" },
            },
            {
                played_at: "2026-12-26T09:58:00.000Z",
                track: { ...spotifyTrack, id: "older" },
            },
        ],
    });
    assert.equal(parsed.items, 4);
    assert.equal(parsed.latestPlayedAt, Date.parse("2026-12-26T10:00:00.000Z"));
    const newerAt = Date.parse("2026-12-26T10:00:00.000Z");
    const olderAt = Date.parse("2026-12-26T09:58:00.000Z");
    assert.deepEqual(
        parsed.events.map((event) => [event.track.id, event.eventAt, event.eventKey]),
        [
            ["newer", newerAt, `newer:${newerAt}`],
            ["older", olderAt, `older:${olderAt}`],
        ],
    );
    assert.equal(parsed.events[0].track.song, "Newer");
    assert.equal(parseSpotifyHistory({ items: "broken" }), null);
    assert.equal(parseSpotifyHistory(null), null);
    assert.deepEqual(parseSpotifyHistory({ items: [] }), {
        events: [],
        latestPlayedAt: null,
        items: 0,
    });
});

test("Lanyard parser uses the provider track start and accepts milliseconds or seconds", () => {
    assert.deepEqual(
        parseLanyardObservation(
            {
                success: true,
                data: {
                    listening_to_spotify: true,
                    spotify: {
                        song: "Song",
                        artist: "Artist",
                        album_art_url: "https://example.org/art.jpg",
                        track_id: "abc123",
                        timestamps: { start: 1_700_000_000_000, end: 1_700_000_200_000 },
                    },
                },
            },
            1_700_000_010_000,
        ),
        {
            kind: "playing",
            observedAt: 1_700_000_010_000,
            eventAt: 1_700_000_000_000,
            track: {
                id: "abc123",
                song: "Song",
                artist: "Artist",
                art: "https://example.org/art.jpg",
            },
        },
    );
    const seconds = parseLanyardObservation(
        {
            success: true,
            data: {
                listening_to_spotify: true,
                spotify: {
                    song: "Song",
                    artist: "Artist",
                    track_id: "abc123",
                    timestamps: { start: 1_700_000_000 },
                },
            },
        },
        1_700_000_010_000,
    );
    assert.equal(seconds.eventAt, 1_700_000_000_000);
    assert.deepEqual(
        parseLanyardObservation({ success: true, data: { listening_to_spotify: false } }, 1234),
        { kind: "inactive", observedAt: 1234 },
    );
    assert.equal(parseLanyardObservation({ success: false }, 1234), null);
    assert.equal(
        parseLanyardObservation(
            {
                success: true,
                data: {
                    listening_to_spotify: true,
                    spotify: { song: "Song", track_id: "abc123", timestamps: { start: "bad" } },
                },
            },
            1234,
        ).eventAt,
        1234,
    );
});

test("legacy KV records validate fields and newest valid record wins", () => {
    const live = {
        song: "Live",
        artist: "A",
        art: "https://example.org/a.jpg",
        id: "live1",
        t: 1000,
        internal: "ignored",
    };
    const last = { song: "Last", artist: "", art: "", id: "last1", t: 2000 };
    assert.deepEqual(legacyTrack(live, last), {
        song: "Last",
        artist: "",
        art: "",
        id: "last1",
        t: 2000,
        observedAt: 2000,
        source: "legacy",
        timeBasis: "legacy",
    });
    assert.equal(legacyTrack({ ...live, id: "bad id" }, null), null);
    assert.equal(legacyTrack({ ...live, art: "http://bad" }, null).art, "");
    assert.deepEqual(legacyTrack({ ...live, t: "soon" }, last), legacyTrack(live, last));
    assert.equal(legacyTrack({ ...live, song: "  " }, last).id, "last1");
});
