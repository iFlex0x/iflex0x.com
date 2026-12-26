import { CONFIG } from "./config";

const documentAssets = new Set([
    "/invoice/site.css",
    "/invoice/invoice.css",
    "/invoice/invoice.js",
]);

export function decideRoute(host: string, path: string) {
    if (host === "localhost" || host === "127.0.0.1") return "pass";
    if (path.includes("%") || path.includes("//")) return "missing";
    const billing = /^\/(?:admin|i|invoice)(?:\/|$)/i.test(path);
    if (host === CONFIG.invoiceHost) {
        if (path === "/robots.txt") return "robots";
        if (path.startsWith("/invoice/")) return documentAssets.has(path) ? "pass" : "missing";
        if (path === "/admin" || path.startsWith("/admin/") || path.startsWith("/i/"))
            return "pass";
        return "missing";
    }
    if (billing) return "missing";
    if (host.endsWith(".pages.dev")) return "redirect";
    return host === CONFIG.domain || host === `www.${CONFIG.domain}` ? "pass" : "missing";
}
