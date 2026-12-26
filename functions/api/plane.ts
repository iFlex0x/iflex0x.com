import { getCache } from "../_lib/cache.ts";
import { FLEET, type Aircraft } from "../_lib/fleet.ts";

type CommonsInfo = {
    thumburl?: string;
    url?: string;
    descriptionurl?: string;
    extmetadata?: {
        Artist?: { value?: string };
        LicenseShortName?: { value?: string };
    };
};

const CACHE = getCache();

async function picture(plane: Aircraft) {
    const query = new URL("https://commons.wikimedia.org/w/api.php");
    query.searchParams.set("action", "query");
    query.searchParams.set("titles", plane.file);
    query.searchParams.set("prop", "imageinfo");
    query.searchParams.set("iiprop", "url|extmetadata");
    query.searchParams.set("iiurlwidth", "1280");
    query.searchParams.set("format", "json");

    const res = await fetch(query, {
        signal: AbortSignal.timeout(6000),
        headers: { "User-Agent": "iFlexAircraft/1.0 (https://iflex0x.com/)" },
    });
    if (!res.ok) return null;

    const body = (await res.json()) as {
        query?: { pages?: Record<string, { imageinfo?: CommonsInfo[] }> };
    };
    const info = Object.values(body.query?.pages ?? {})[0]?.imageinfo?.[0];
    if (!info) return null;
    const src = [info.thumburl, info.url].find(
        (url) =>
            url?.startsWith("https://thumb.wikimedia.org/") ||
            url?.startsWith("https://upload.wikimedia.org/"),
    );
    if (!src || !info.descriptionurl?.startsWith("https://commons.wikimedia.org/")) return null;

    const artist = String(info.extmetadata?.Artist?.value ?? "")
        .replace(/<[^>]*>/g, "")
        .trim();
    const license = info.extmetadata?.LicenseShortName?.value ?? "";
    const by = artist || "Wikimedia Commons";

    return {
        reg: plane.reg,
        src,
        alt: `${plane.model} · ${plane.reg}`,
        link: info.descriptionurl,
        by: license ? `${by} (${license})` : by,
    };
}

export const onRequest: PagesFunction = async (ctx) => {
    if (!["GET", "HEAD"].includes(ctx.request.method))
        return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    const url = new URL(ctx.request.url);
    const start = Math.floor(Date.now() / 86400000);
    const cacheKey = new Request(`${url.origin}${url.pathname}?day=${start}`, { method: "GET" });
    const head = ctx.request.method === "HEAD";
    const hit = await CACHE.match(cacheKey);
    if (hit) return head ? new Response(null, { headers: hit.headers }) : hit;

    const plane = FLEET[start % FLEET.length];

    let payload: Awaited<ReturnType<typeof picture>> = null;
    try {
        payload = await picture(plane);
    } catch {
        console.error("plane: commons failed");
    }

    const res = Response.json(payload ?? {}, {
        headers: { "Cache-Control": `public, s-maxage=${payload ? 3600 : 60}` },
    });
    ctx.waitUntil(CACHE.put(cacheKey, res.clone()));
    return head ? new Response(null, { headers: res.headers }) : res;
};
