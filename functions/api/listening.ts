import { getCache } from "../_lib/cache.ts";

type ListenEnv = {
    Z_LISTEN: KVNamespace;
};

interface Lanyard {
    listening_to_spotify?: boolean;
    spotify?: {
        song?: string;
        artist?: string;
        album_art_url?: string;
        track_id?: string;
    };
}

interface Stored {
    song: string;
    artist: string;
    art: string;
    id: string;
    t: number;
}

const CACHE = getCache();
const LANYARD = "https://api.lanyard.rest/v1/users/1007939118925361212";
const REFRESH_MS = 120_000;

async function currentTrack(): Promise<Stored | null> {
    try {
        const res = await fetch(LANYARD, { signal: AbortSignal.timeout(4000) });
        if (!res.ok) return null;
        const { data } = (await res.json()) as { data?: Lanyard };
        const track = data?.spotify;
        if (
            data?.listening_to_spotify !== true ||
            typeof track?.song !== "string" ||
            !track.song.trim() ||
            typeof track.track_id !== "string" ||
            !/^[a-z0-9]+$/i.test(track.track_id)
        )
            return null;

        return {
            song: track.song,
            artist: typeof track.artist === "string" ? track.artist : "",
            art:
                typeof track.album_art_url === "string" &&
                track.album_art_url.startsWith("https://")
                    ? track.album_art_url
                    : "",
            id: track.track_id,
            t: Date.now(),
        };
    } catch {
        console.warn("listening: lanyard failed");
        return null;
    }
}

async function remember(store: KVNamespace, track: Stored) {
    // A song on repeat should not keep the timestamp of its first play.
    // Keep the last observation in one key, without writing on every poll.
    try {
        const previous = await store.get<Stored>("live", "json");
        if (previous?.id !== track.id || track.t - previous.t >= REFRESH_MS) {
            await store.put("live", JSON.stringify(track));
        }
    } catch {
        console.warn("listening: could not save track");
    }
}

async function lastTrack(store: KVNamespace) {
    try {
        // Older deployments moved the record to "last" when playback stopped.
        return (
            (await store.get<Stored>("live", "json")) ?? (await store.get<Stored>("last", "json"))
        );
    } catch {
        console.warn("listening: could not load track");
        return null;
    }
}

export const onRequest: PagesFunction<ListenEnv> = async (ctx) => {
    const { method, url } = ctx.request;
    if (method !== "GET" && method !== "HEAD")
        return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });

    const { origin, pathname } = new URL(url);
    const key = new Request(origin + pathname);
    let response = await CACHE.match(key);
    if (!response) {
        const current = await currentTrack();
        if (current) ctx.waitUntil(remember(ctx.env.Z_LISTEN, current));
        const track = current ?? (await lastTrack(ctx.env.Z_LISTEN));
        response = Response.json(
            {
                song: track?.song,
                artist: track?.artist,
                art: track?.art,
                id: track?.id,
                t: track?.t,
                live: !!current,
            },
            {
                headers: { "Cache-Control": "public, s-maxage=15" },
            },
        );
        ctx.waitUntil(CACHE.put(key, response.clone()));
    }
    return method === "HEAD" ? new Response(null, { headers: response.headers }) : response;
};
