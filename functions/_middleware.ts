import { CONFIG } from "./_lib/config.ts";
import { decideRoute } from "./_lib/routing.ts";

type GatewayEnv = {
    BILLING: Fetcher;
};

const SECURITY = {
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "X-Permitted-Cross-Domain-Policies": "none",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "Permissions-Policy": "geolocation=(), camera=(), microphone=(), payment=()",
};

function robotsResponse(): Response {
    return new Response("User-agent: *\nDisallow: /\n", {
        status: 200,
        headers: {
            ...SECURITY,
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "public, max-age=3600",
        },
    });
}

function lockedResponse(status: 404 | 503, text: string): Response {
    return new Response(text, {
        status,
        headers: {
            ...SECURITY,
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": status === 503 ? "private, no-store" : "no-store",
        },
    });
}

export const onRequest: PagesFunction<GatewayEnv> = async (ctx) => {
    const url = new URL(ctx.request.url);
    const route = decideRoute(url.hostname, url.pathname);
    if (route === "robots") return robotsResponse();
    if (route === "missing") return lockedResponse(404, "not found");
    if (route === "redirect") {
        url.hostname = CONFIG.domain;
        return Response.redirect(url, 302);
    }
    if (route === "invoice") {
        try {
            if (!ctx.env.BILLING || typeof ctx.env.BILLING.fetch !== "function") {
                return lockedResponse(503, "temporarily unavailable");
            }
            return await ctx.env.BILLING.fetch(ctx.request);
        } catch {
            console.error("billing gateway failed");
            return lockedResponse(503, "temporarily unavailable");
        }
    }
    return ctx.next();
};
