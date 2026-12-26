import type { MusicEnv } from "./room.ts";
import type { PublicTrack } from "./state.ts";

export { ListeningRoom } from "./room.ts";

const HEADERS = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
};

function snapshotResponse(snapshot: PublicTrack, method: string): Response {
    return new Response(method === "HEAD" ? null : JSON.stringify(snapshot), {
        status: 200,
        headers: HEADERS,
    });
}

export default {
    async fetch(request: Request, env: MusicEnv): Promise<Response> {
        const url = new URL(request.url);
        if (url.pathname !== "/api/listening") {
            return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
        }
        const method = request.method.toUpperCase();
        if (method !== "GET" && method !== "HEAD") {
            return new Response(null, {
                status: 405,
                headers: { Allow: "GET, HEAD", "Cache-Control": "no-store" },
            });
        }
        try {
            const snapshot = await env.LISTENING.getByName("owner").getSnapshot();
            return snapshotResponse(snapshot, method);
        } catch {
            console.error(JSON.stringify({ event: "music_worker", error: "snapshot_failed" }));
            return new Response(JSON.stringify({ error: "unavailable" }), {
                status: 503,
                headers: { ...HEADERS, "Retry-After": "10" },
            });
        }
    },

    async scheduled(
        _controller: ScheduledController,
        env: MusicEnv,
        _ctx: ExecutionContext,
    ): Promise<void> {
        try {
            await env.LISTENING.getByName("owner").tick();
        } catch {
            console.error(JSON.stringify({ event: "music_worker", error: "cron_failed" }));
            throw new Error("music collection failed");
        }
    },
} satisfies ExportedHandler<MusicEnv>;
