import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestHarness } from "wrangler";

function lanyard(song, id, start, live = true) {
    return {
        success: true,
        data: {
            listening_to_spotify: live,
            spotify: live
                ? {
                      song,
                      artist: "Artist " + id,
                      album_art_url: `https://example.org/${id}.jpg`,
                      track_id: id,
                      timestamps: { start },
                  }
                : null,
        },
    };
}

async function harness(t) {
    const originalFetch = globalThis.fetch;
    const state = { calls: 0, payload: lanyard("A", "A", Date.now() - 1000) };
    globalThis.fetch = async (input, init) => {
        const url = new URL(typeof input === "string" ? input : input.url);
        if (url.hostname === "api.lanyard.rest") {
            state.calls++;
            return Response.json(state.payload);
        }
        return originalFetch(input, init);
    };
    const server = createTestHarness({
        workers: [{ configPath: "workers/music/wrangler.toml" }],
    });
    t.after(async () => {
        await server.close();
        globalThis.fetch = originalFetch;
    });
    await server.listen();
    return { server, state };
}

test("music worker serves only GET/HEAD listening snapshots with no-store headers", async (t) => {
    const { server, state } = await harness(t);
    const first = await server.fetch("https://iflex0x.com/api/listening");
    assert.equal(first.status, 200);
    assert.equal(first.headers.get("cache-control"), "no-store");
    assert.equal(first.headers.get("content-type"), "application/json; charset=utf-8");
    const body = await first.json();
    assert.equal(body.id, "A");
    assert.equal(body.live, true);
    assert.equal(state.calls, 1);

    const head = await server.fetch("https://iflex0x.com/api/listening", { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(head.body, null);
    assert.equal(head.headers.get("cache-control"), "no-store");
    assert.equal(state.calls, 1, "HEAD within the coalescing window does not refresh upstream");

    for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) {
        const response = await server.fetch("https://iflex0x.com/api/listening", { method });
        assert.equal(response.status, 405);
        assert.equal(response.headers.get("allow"), "GET, HEAD");
    }
    assert.equal(state.calls, 1, "unsupported methods never contact the provider");

    const missing = await server.fetch("https://iflex0x.com/elsewhere");
    assert.equal(missing.status, 404);
});

test("cron collects songs with zero visitors and survives durable object eviction", async (t) => {
    const { server, state } = await harness(t);
    const worker = server.getWorker();
    state.payload = lanyard("Collected", "E", Date.now() - 5000);
    await worker.scheduled({ cron: "* * * * *", scheduledTime: new Date() });
    assert.equal(state.calls, 1);

    await new Promise((resolve) => setTimeout(resolve, 2100));
    state.payload = lanyard("", "", 0, false);
    await worker.scheduled({ cron: "* * * * *", scheduledTime: new Date() });
    assert.equal(state.calls, 2);

    // A later visitor gets the collector's durable result, even after eviction and provider failure.
    await worker.evictDurableObject("ListeningRoom", { name: "owner" });
    state.payload = new Response(null, { status: 503 });
    const response = await server.fetch("https://iflex0x.com/api/listening");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.json();
    assert.equal(body.id, "E");
    assert.equal(body.live, false);
    assert.equal(body.artist, "Artist E");
});
