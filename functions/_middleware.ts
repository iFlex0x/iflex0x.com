import { CONFIG } from "./_lib/config";
import { textResponse } from "./_lib/http";
import { robotsResponse } from "./_lib/layout";
import { decideRoute } from "./_lib/routing";
import type { Env } from "./_lib/types";

export const onRequest: PagesFunction<Env> = async (ctx) => {
    const url = new URL(ctx.request.url);
    const route = decideRoute(url.hostname, url.pathname);
    if (route === "robots") return robotsResponse();
    if (route === "missing") return textResponse("not found", 404);
    if (route === "redirect") {
        url.hostname = CONFIG.domain;
        return Response.redirect(url, 302);
    }

    if (url.hostname !== CONFIG.invoiceHost) return ctx.next();
    try {
        const response = await ctx.next();
        response.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive, nosnippet");
        response.headers.set("Cache-Control", "private, no-store");
        response.headers.set("Referrer-Policy", "no-referrer");
        response.headers.set("X-Content-Type-Options", "nosniff");
        return response;
    } catch {
        console.error("billing request failed");
        return textResponse("temporarily unavailable", 503);
    }
};
