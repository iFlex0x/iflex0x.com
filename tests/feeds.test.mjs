import assert from "node:assert/strict";
import { test } from "node:test";

// Exercise the Pages gateway with a stub service binding and in-memory edge cache.
const cache = new Map();
const deleted = [];
globalThis.caches = {
    default: {
        async match(key) {
            return cache.get(key.url)?.clone();
        },
        async put(key, response) {
            cache.set(key.url, response);
        },
        async delete(key) {
            deleted.push(key.url);
            return cache.delete(key.url);
        },
    },
};
const { onRequest } = await import("../functions/api/listening.ts");

function listener(t, upstream) {
    cache.clear();
    deleted.length = 0;
    const calls = [];
    const store = {
        fetch: t.mock.fn(async (request) => {
            calls.push({ url: request.url, method: request.method });
            return typeof upstream === "function" ? upstream(request) : upstream;
        }),
    };
    const request = async (method = "GET") => {
        const pending = [];
        const response = await onRequest({
            request: new Request("https://iflex0x.com/api/listening", { method }),
            env: { MUSIC: store },
            waitUntil: (task) => pending.push(task),
        });
        await Promise.all(pending);
        return response;
    };
    return { calls, request, store };
}

test("the listening gateway forwards GET and HEAD to the collector without stale caching", async (t) => {
    const snapshot = {
        song: "Title",
        artist: "Artist",
        art: "https://example.org/art",
        id: "id",
        t: 1000,
        live: true,
    };
    const { request, store, calls } = listener(
        t,
        new Response(JSON.stringify(snapshot), {
            headers: {
                "Content-Type": "application/json",
                "Cache-Control": "public, s-maxage=600",
            },
        }),
    );
    cache.set("https://iflex0x.com/api/listening", new Response("stale"));
    const response = await request();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), snapshot);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal(response.headers.get("Content-Type"), "application/json; charset=utf-8");
    assert.equal(store.fetch.mock.callCount(), 1);
    assert.deepEqual(calls, [{ url: "https://iflex0x.com/api/listening", method: "GET" }]);
    assert.deepEqual(deleted, ["https://iflex0x.com/api/listening"]);

    const head = await request("HEAD");
    assert.equal(head.status, 200);
    assert.equal(head.body, null);
    assert.equal(head.headers.get("Cache-Control"), "no-store");
    assert.equal(store.fetch.mock.callCount(), 2);
    assert.equal(calls[1].method, "HEAD");
});

test("the listening gateway rejects writes without touching the collector", async (t) => {
    const { request, store } = listener(t, new Response("{}"));
    for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) {
        const response = await request(method);
        assert.equal(response.status, 405);
        assert.equal(response.headers.get("Allow"), "GET, HEAD");
        assert.equal(response.headers.get("Cache-Control"), "no-store");
    }
    assert.equal(store.fetch.mock.callCount(), 0);
});

test("collector errors fail as unavailable and never as empty music", async (t) => {
    for (const upstream of [
        new Response(JSON.stringify({ live: false }), {
            status: 503,
            headers: { "Content-Type": "application/json" },
        }),
        new Response("not json", { headers: { "Content-Type": "text/plain" } }),
        async () => {
            throw new Error("binding down");
        },
    ]) {
        const { request } = listener(t, upstream);
        const response = await request();
        assert.equal(response.status, 503);
        assert.equal(response.headers.get("Cache-Control"), "no-store");
        assert.match(response.headers.get("Content-Type"), /^application\/json/);
    }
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
