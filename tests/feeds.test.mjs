import assert from "node:assert/strict";
import { test } from "node:test";

// Exercise the Pages handler with in-memory edge cache and KV, without calling Lanyard.
const cache = new Map();
globalThis.caches = {
    default: {
        async match(key) {
            return cache.get(key.url)?.clone();
        },
        async put(key, response) {
            cache.set(key.url, response);
        },
    },
};
const { onRequest } = await import("../functions/api/listening.ts");
const track = {
    song: "Title",
    artist: "Artist",
    album_art_url: "https://example.org/art",
    track_id: "id",
};

function listener(t) {
    cache.clear();
    const records = new Map();
    const store = {
        get: async (key) => records.get(key),
        put: t.mock.fn(async (key, value) => records.set(key, JSON.parse(value))),
    };
    const request = async (method = "GET") => {
        const pending = [];
        const response = await onRequest({
            request: new Request("https://example.org/api/listening", { method }),
            env: { Z_LISTEN: store },
            waitUntil: (task) => pending.push(task),
        });
        await Promise.all(pending);
        return response;
    };
    return { records, request, store };
}

test("repeat playback advances the last observation without writing at every poll", async (t) => {
    const { request, store } = listener(t);
    let playing = true;
    let now = 1000000;
    t.mock.method(Date, "now", () => now);
    t.mock.method(globalThis, "fetch", async () =>
        Response.json({ data: { listening_to_spotify: playing, spotify: track } }),
    );
    const poll = async () => {
        cache.clear();
        return (await request()).json();
    };

    const first = await poll();
    assert.equal(first.live, true);
    assert.equal(first.id, track.track_id);
    now += 30_000;
    await poll();
    assert.equal(store.put.mock.callCount(), 1);
    now += 180_000;
    const latest = await poll();
    playing = false;
    now += 60_000;
    assert.deepEqual(await poll(), { ...latest, live: false });
    assert.deepEqual(await poll(), { ...latest, live: false });
    assert.equal(store.put.mock.callCount(), 2);
});

test("a missing live response never overwrites the last known track or marks it live", async (t) => {
    const { request, records, store } = listener(t);
    t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
    assert.deepEqual(await (await request()).json(), { live: false });
    const previous = { song: "Previous", id: "older", t: 2000 };
    records.set("last", previous);
    cache.clear();
    assert.deepEqual(await (await request()).json(), { ...previous, live: false });
    assert.equal(store.put.mock.callCount(), 0);
});

test("HEAD reuses GET cache and unsupported methods skip the upstream request", async (t) => {
    const { request } = listener(t);
    const upstream = t.mock.method(globalThis, "fetch", async () => Response.json({ data: {} }));
    const get = await request();
    const head = await request("HEAD");
    assert.equal(head.body, null);
    assert.equal(head.headers.get("Cache-Control"), get.headers.get("Cache-Control"));
    assert.equal((await request("POST")).status, 405);
    assert.equal(upstream.mock.callCount(), 1);
});

test("a live track can be shown without a cover and extra KV fields stay private", async (t) => {
    const { request, records } = listener(t);
    t.mock.method(globalThis, "fetch", async () =>
        Response.json({
            data: { listening_to_spotify: true, spotify: { ...track, album_art_url: null } },
        }),
    );
    assert.equal((await (await request()).json()).art, "");
    cache.clear();
    records.set("live", { song: "Last", id: "id", internal: "private" });
    t.mock.method(globalThis, "fetch", async () => Response.json({ data: {} }));
    assert.deepEqual(await (await request()).json(), { song: "Last", id: "id", live: false });
});

test("the aircraft cache rolls over at midnight UTC and HEAD returns no body", async (t) => {
    const { onRequest: plane } = await import("../functions/api/plane.ts");
    cache.clear();
    let thumburl = "https://thumb.wikimedia.org/photo.jpg";
    let now = Date.parse("2026-12-26T23:59:59Z");
    t.mock.method(Date, "now", () => now);
    const upstream = t.mock.method(globalThis, "fetch", async () =>
        Response.json({
            query: {
                pages: {
                    one: {
                        imageinfo: [
                            {
                                thumburl,
                                url: "https://upload.wikimedia.org/photo.jpg",
                                descriptionurl: "https://commons.wikimedia.org/wiki/File:photo.jpg",
                            },
                        ],
                    },
                },
            },
        }),
    );
    const get = async (method = "GET") =>
        plane({
            request: new Request("https://example.org/api/plane", { method }),
            waitUntil() {},
        });
    const today = await (await get()).json();
    assert.ok(today.reg);
    assert.equal(today.src, thumburl);
    assert.equal((await get("HEAD")).body, null);
    assert.equal(upstream.mock.callCount(), 1);
    thumburl = "https://example.org/untrusted.jpg";
    now += 1000;
    const tomorrow = await (await get()).json();
    assert.equal(tomorrow.src, "https://upload.wikimedia.org/photo.jpg");
    assert.notEqual(tomorrow.reg, today.reg);
    assert.equal(upstream.mock.callCount(), 2);
});
