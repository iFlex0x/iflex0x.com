import { CONFIG } from "./config.ts";

const billing = /^\/(?:admin|i|invoice)(?:\/|$)/i;
const INVOICE_HOST = "invoice.iflex0x.com";

export type HostRoute = "invoice" | "robots" | "pass" | "redirect" | "missing";

export function decideRoute(host: string, path: string): HostRoute {
    if (host === "localhost" || host === "127.0.0.1") return "pass";
    if (path.includes("%") || path.includes("//")) return "missing";
    if (host === INVOICE_HOST) {
        if (path === "/robots.txt") return "robots";
        if (billing.test(path)) return "invoice";
        return "missing";
    }
    if (billing.test(path)) return "missing";
    if (host.endsWith(".pages.dev")) return "redirect";
    return host === CONFIG.domain || host === `www.${CONFIG.domain}` ? "pass" : "missing";
}
