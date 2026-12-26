// Loopback only. This harness always starts with disposable D1 data and has no remote database binding.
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
                d1_databases: [
                    { binding: "INVOICES_DB", database_name: "demo", database_id: "local" },
                ],
                services: [{ binding: "MUSIC", service: "iflex-music" }],
                vars: {
                    ENVIRONMENT: "dev",
                    DEV_BYPASS_ACCESS: "1",
                    DEMO: "1",
                    ACCESS_TEAM_DOMAIN: "https://example.invalid",
                    ACCESS_AUD: "local",
                    ADMIN_EMAIL: "demo@example.invalid",
                },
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
await worker.applyD1Migrations("INVOICES_DB");

async function write(path, body, revision) {
    const response = await worker.fetch(origin + "/admin/api/invoices" + path, {
        method: "POST",
        headers: {
            Origin: origin,
            "Sec-Fetch-Site": "same-origin",
            "X-Admin-Request": "1",
            "Content-Type": "application/json",
            ...(revision ? { "X-Invoice-Revision": revision } : {}),
        },
        body: JSON.stringify(body),
    });
    if (!response.ok) throw Error(await response.text());
    return response.json();
}
const day = (offset) => new Date(Date.now() + 86400000 * offset).toISOString().slice(0, 10);
for (const [name, number, age, due, rate, paid] of [
    ["Orbit Pictures", "DEMO-01", 34, -20, 335, true],
    ["Radio North", "DEMO-02", 22, -8, 220, false],
    ["Frame by Frame", "DEMO-03", 6, 8, 480, true],
    ["Daybreak Studio", "DEMO-04", 2, 12, 650, false],
]) {
    const { id } = await write("", {
        number,
        issuedOn: day(-age),
        dueOn: day(due),
        clientName: name,
        clientSub: "Creative production",
        clientLines: ["studio@example.invalid"],
        items: [
            {
                title: "Launch trailer",
                desc: "Editing, colour and sound design",
                qty: "1",
                rate: String(rate),
            },
            { title: "Channel thumbnails", desc: "Two final concepts", qty: "2", rate: "80" },
        ],
        discount: "30",
        discountLabel: "Series",
        note: "Thank you for the project. Please include the invoice number with your payment.",
    });
    if (paid) {
        const { revision } = await (
            await worker.fetch(origin + "/admin/api/invoices/" + id)
        ).json();
        await write("/" + id + "/action", { action: "paid" }, revision);
    }
}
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
    if (
        path === "/admin" ||
        (path.startsWith("/admin/") && !path.startsWith("/admin/assets/")) ||
        path.startsWith("/i/") ||
        path === "/api/listening" ||
        path === "/api/plane"
    ) {
        const headers = new Headers(req.headers);
        headers.delete("host");
        const chunks = [];
        let length = 0;
        for await (const chunk of req) {
            length += chunk.length;
            if (length > 65536) return new Response(null, { status: 413 });
            chunks.push(chunk);
        }
        const body = chunks.length ? Buffer.concat(chunks) : undefined;
        return worker.fetch(url.href, { method: req.method, headers, body });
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
}).listen(port, "127.0.0.1", () => console.log("Local demo", origin, "and", origin + "/admin"));
