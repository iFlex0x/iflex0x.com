// Loopback only. Public site harness with a local music Worker and no remote bindings.
import { createServer } from "node:http";
import { readdir, readFile } from "node:fs/promises";
import { extname, sep } from "node:path";
import { createTestHarness } from "wrangler";
const port = Number(process.env.DEMO_PORT || 4341);
const host = "localhost:" + port;
const origin = "http://" + host;
const server = createTestHarness({
    workers: [
        {
            config: {
                name: "iflex-demo",
                main: process.env.DEMO_WORKER || ".wrangler/demo/index.js",
                compatibility_date: "2026-10-16",
                services: [{ binding: "MUSIC", service: "iflex-music" }],
            },
        },
        {
            config: {
                name: "iflex-music",
                main: "workers/music/src/index.ts",
                compatibility_date: "2026-12-26",
                kv_namespaces: [{ binding: "Z_LISTEN", id: "local" }],
                durable_objects: {
                    bindings: [{ name: "LISTENING", class_name: "ListeningRoom" }],
                },
                migrations: [{ tag: "v1", new_sqlite_classes: ["ListeningRoom"] }],
            },
        },
    ],
});
await server.listen();
const worker = server.getWorker();
const mime = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css",
    ".js": "text/javascript",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".woff2": "font/woff2",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
};
const files = new Set(
    (await readdir("dist", { recursive: true })).map((file) => "/" + file.split(sep).join("/")),
);
async function serve(req) {
    if (req.headers.host !== host || !req.url.startsWith("/") || req.url.startsWith("//"))
        return new Response(null, { status: 403 });
    const url = new URL(req.url, origin);
    if (url.origin !== origin) return new Response(null, { status: 403 });
    const path = url.pathname;
    if (path === "/api/listening" || path === "/api/plane") {
        const headers = new Headers(req.headers);
        headers.delete("host");
        return worker.fetch(url.href, { method: req.method, headers });
    }
    const file = path.endsWith("/") ? path + "index.html" : path;
    if (!files.has(file) || !mime[extname(file)]) return new Response("Not found", { status: 404 });
    return new Response(await readFile("dist" + file), {
        headers: { "Content-Type": mime[extname(file)] },
    });
}
createServer(async (req, res) => {
    try {
        const response = await serve(req);
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
        console.error(error.message);
        if (!res.headersSent) res.statusCode = 503;
        res.end("Preview unavailable");
    }
}).listen(port, "127.0.0.1", () => console.log("Local demo", origin));
