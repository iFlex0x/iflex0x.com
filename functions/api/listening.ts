type ListenEnv = {
    MUSIC: Fetcher;
};

const NO_STORE = "no-store";

function unavailable(): Response {
    return new Response(JSON.stringify({ error: "unavailable" }), {
        status: 503,
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": NO_STORE,
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
            "Retry-After": "10",
        },
    });
}

export const onRequest: PagesFunction<ListenEnv> = async (ctx) => {
    const { method, url } = ctx.request;
    if (method !== "GET" && method !== "HEAD") {
        return new Response(null, {
            status: 405,
            headers: { Allow: "GET, HEAD", "Cache-Control": NO_STORE },
        });
    }

    const { origin, pathname } = new URL(url);
    const key = new Request(origin + pathname);
    const cache = (caches as unknown as { default?: Cache }).default;
    if (cache && typeof cache.delete === "function") {
        ctx.waitUntil(cache.delete(key).catch(() => false));
    }

    try {
        const upstream = await ctx.env.MUSIC.fetch(ctx.request);
        if (!upstream.ok) return unavailable();
        if (!upstream.headers.get("content-type")?.includes("application/json")) {
            return unavailable();
        }
        const headers = new Headers({
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": NO_STORE,
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
        });
        return new Response(method === "HEAD" ? null : upstream.body, {
            status: 200,
            headers,
        });
    } catch {
        console.warn("listening: collector unavailable");
        return unavailable();
    }
};
