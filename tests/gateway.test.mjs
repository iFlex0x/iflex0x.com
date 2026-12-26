import assert from "node:assert/strict";
import { test } from "node:test";
import { decideRoute } from "../functions/_lib/routing.ts";
import { onRequest } from "../functions/_middleware.ts";

test("host routing keeps billing paths on the invoice host only", () => {
    const cases = [
        ["localhost", "/admin", "pass"],
        ["127.0.0.1", "/i/token", "pass"],
        ["invoice.iflex0x.com", "/robots.txt", "robots"],
        ["invoice.iflex0x.com", "/admin", "invoice"],
        ["invoice.iflex0x.com", "/admin/assets/admin.js", "invoice"],
        ["invoice.iflex0x.com", "/admin/api/templates", "invoice"],
        ["invoice.iflex0x.com", "/i/AAAAAAAAAAAAAAAAAAAAAA", "invoice"],
        ["invoice.iflex0x.com", "/invoice/site.css", "invoice"],
        ["invoice.iflex0x.com", "/invoice/admin.js", "invoice"],
        ["invoice.iflex0x.com", "/", "missing"],
        ["iflex0x.com", "/", "pass"],
        ["www.iflex0x.com", "/", "pass"],
        ["iflex0x.com", "/admin", "missing"],
        ["iflex0x.com", "/admin/assets/admin.js", "missing"],
        ["iflex0x.com", "/i/AAAAAAAAAAAAAAAAAAAAAA", "missing"],
        ["iflex0x.com", "/invoice/site.css", "missing"],
        ["iflex0x.com", "/%61dmin", "missing"],
        ["iflex0x.com", "//admin", "missing"],
        ["iflex0x.pages.dev", "/", "redirect"],
        ["preview.iflex0x.pages.dev", "/work/", "redirect"],
        ["preview.iflex0x.pages.dev", "/admin", "missing"],
        ["preview.iflex0x.pages.dev", "/i/AAAAAAAAAAAAAAAAAAAAAA", "missing"],
        ["evil.example", "/", "missing"],
    ];
    for (const [host, path, expected] of cases) {
        assert.equal(decideRoute(host, path), expected, host + path);
    }
});

function context(request, env, next = async () => new Response("public", { status: 200 })) {
    let nextCalls = 0;
    return {
        ctx: {
            request,
            env,
            next: async () => {
                nextCalls++;
                return await next();
            },
            waitUntil() {},
        },
        nextCalls: () => nextCalls,
    };
}

test("the gateway forwards invoice requests to the private service with request data intact", async () => {
    const seen = [];
    const binding = {
        async fetch(request) {
            seen.push({
                url: request.url,
                method: request.method,
                assertion: request.headers.get("Cf-Access-Jwt-Assertion"),
                type: request.headers.get("Content-Type"),
                body: request.method === "GET" ? null : await request.text(),
            });
            return new Response("worker response", {
                status: 403,
                headers: { "X-Robots-Tag": "noindex", "Cache-Control": "private, no-store" },
            });
        },
    };
    const request = new Request("https://invoice.iflex0x.com/admin/api/preview", {
        method: "POST",
        headers: {
            "Cf-Access-Jwt-Assertion": "opaque-assertion",
            "Content-Type": "application/json",
            "X-Admin-Request": "1",
        },
        body: '{"probe":true}',
    });
    const { ctx, nextCalls } = context(request, { BILLING: binding });
    const response = await onRequest(ctx);
    assert.equal(response.status, 403);
    assert.equal(await response.text(), "worker response");
    assert.equal(response.headers.get("X-Robots-Tag"), "noindex");
    assert.equal(nextCalls(), 0);
    assert.deepEqual(seen, [
        {
            url: "https://invoice.iflex0x.com/admin/api/preview",
            method: "POST",
            assertion: "opaque-assertion",
            type: "application/json",
            body: '{"probe":true}',
        },
    ]);

    const doc = new Request("https://invoice.iflex0x.com/invoice/site.css");
    const docContext = context(doc, { BILLING: binding });
    const docResponse = await onRequest(docContext.ctx);
    assert.equal(docResponse.status, 403);
    assert.equal(seen.at(-1).url, "https://invoice.iflex0x.com/invoice/site.css");
    assert.equal(docContext.nextCalls(), 0);
});

test("the gateway fails closed when the billing binding is unavailable", async () => {
    for (const env of [
        {},
        { BILLING: {} },
        {
            BILLING: {
                async fetch() {
                    throw new Error("binding unavailable");
                },
            },
        },
    ]) {
        for (const path of [
            "/admin",
            "/admin/assets/admin.js",
            "/i/AAAAAAAAAAAAAAAAAAAAAA",
            "/invoice/site.css",
        ]) {
            const request = new Request("https://invoice.iflex0x.com" + path);
            const { ctx, nextCalls } = context(request, env);
            const response = await onRequest(ctx);
            assert.equal(response.status, 503, path);
            assert.equal(response.headers.get("Cache-Control"), "private, no-store");
            assert.match(response.headers.get("X-Robots-Tag"), /noindex/);
            assert.equal(response.headers.get("Referrer-Policy"), "no-referrer");
            assert.equal(nextCalls(), 0);
            assert.equal(await response.text(), "temporarily unavailable");
        }
    }
});

test("robots, public host, preview host and invoice host boundaries stay separate", async () => {
    const bindingCalls = [];
    const env = {
        BILLING: {
            async fetch(request) {
                bindingCalls.push(request.url);
                return new Response("unexpected", { status: 200 });
            },
        },
    };

    const robots = context(new Request("https://invoice.iflex0x.com/robots.txt"), env);
    const robotsResponse = await onRequest(robots.ctx);
    assert.equal(robotsResponse.status, 200);
    assert.match(await robotsResponse.text(), /Disallow: \//);
    assert.equal(robotsResponse.headers.get("Cache-Control"), "public, max-age=3600");
    assert.match(robotsResponse.headers.get("X-Robots-Tag"), /noindex/);
    assert.equal(robotsResponse.headers.get("Referrer-Policy"), "no-referrer");
    assert.equal(robotsResponse.headers.get("X-Content-Type-Options"), "nosniff");

    const publicAdmin = context(new Request("https://iflex0x.com/admin"), env);
    const publicResponse = await onRequest(publicAdmin.ctx);
    assert.equal(publicResponse.status, 404);
    assert.equal(publicResponse.headers.get("Cache-Control"), "no-store");
    assert.match(publicResponse.headers.get("X-Robots-Tag"), /noindex/);
    assert.equal(publicAdmin.nextCalls(), 0);

    const previewRoot = context(new Request("https://preview.iflex0x.pages.dev/work/?x=1"), env);
    const redirect = await onRequest(previewRoot.ctx);
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.get("Location"), "https://iflex0x.com/work/?x=1");
    assert.equal(previewRoot.nextCalls(), 0);

    const previewAdmin = context(new Request("https://preview.iflex0x.pages.dev/admin"), env);
    assert.equal((await onRequest(previewAdmin.ctx)).status, 404);
    assert.equal(previewAdmin.nextCalls(), 0);

    const invoiceRoot = context(new Request("https://invoice.iflex0x.com/"), env);
    assert.equal((await onRequest(invoiceRoot.ctx)).status, 404);
    assert.equal(invoiceRoot.nextCalls(), 0);

    const publicRoot = context(
        new Request("https://iflex0x.com/"),
        env,
        async () => new Response("home", { status: 200 }),
    );
    const home = await onRequest(publicRoot.ctx);
    assert.equal(home.status, 200);
    assert.equal(await home.text(), "home");
    assert.equal(publicRoot.nextCalls(), 1);

    assert.deepEqual(bindingCalls, []);
});
