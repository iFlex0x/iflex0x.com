import { PREPAINT, THEME_BUTTON } from "./theme";
import { CONFIG, SITE_URL } from "./config";
import { escapeHtml } from "./html";
import { htmlResponse, textResponse } from "./http";
import type { PageKind } from "./http";

type FooterOptions =
    | { footer: "site" }
    | { footer: "document"; footerMeta: { number: string; expiry: string } }
    | { footer: "none" };

type PageShellOptions = {
    title: string;
    nonce?: string;
    kind: PageKind;
    body: string;
    scripts?: string[];
    head?: string;
} & FooterOptions;

const PRINT_BUTTON = `<button class="Z_Print" id="print" type="button" aria-label="Print or save PDF" title="Print or save PDF" hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg></button>`;

function siteFooter(): string {
    return `<footer class="admin-foot">
        <a href="${escapeHtml(SITE_URL)}">${escapeHtml(CONFIG.domain)} ↗</a>
        <span id="Z_Zulu"><time data-clock></time> UTC</span>
    </footer>`;
}

function documentFooter(meta: { number: string; expiry: string }): string {
    return `<footer class="doc-foot">
    <span><b>iflex0x</b> / <a href="${escapeHtml(SITE_URL)}">${escapeHtml(CONFIG.domain)}</a></span>
    <span class="doc-foot-meta">
        <span>invoice #${escapeHtml(meta.number)}</span>
        <span>link valid until ${escapeHtml(meta.expiry)}</span>
    </span>
</footer>
`;
}

export function pageShell(opts: PageShellOptions): string {
    const themed = opts.kind !== "error";
    const scripts = [...(themed ? ["/ui/controls.js"] : []), ...(opts.scripts ?? [])]
        .map((src) => `<script src="${src}" defer></script>`)
        .join("");
    const footer =
        opts.footer === "site"
            ? siteFooter()
            : opts.footer === "document"
              ? documentFooter(opts.footerMeta)
              : "";
    const themeScript = themed ? `<script nonce="${opts.nonce}">${PREPAINT}</script>` : "";
    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(opts.title)}</title>
<meta name="robots" content="noindex, nofollow, noarchive, nosnippet">
<meta name="referrer" content="no-referrer">
<meta name="darkreader-lock">
<meta name="color-scheme" content="dark light">
<meta name="theme-color" content="#0a0a0b">
<link rel="icon" href="/favicon.png">
<link rel="preload" href="/ui/manrope-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/ui/base.css">
<link rel="stylesheet" href="/invoice/site.css?v=4">
${opts.head ?? ""}
${themeScript}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
${
    opts.kind === "admin"
        ? `<nav class="mast" aria-label="Billing">
<a href="/admin"><img src="/logo.svg" width="84" height="42" alt="iFlex"><span>invoices</span></a>${THEME_BUTTON}</nav>`
        : opts.kind === "invoice"
          ? `<div class="doc-controls">${THEME_BUTTON}${PRINT_BUTTON}</div>`
          : ""
}
${opts.body}`;
    return html + footer + scripts + "</body></html>";
}

function errorPage(
    title: string,
    message: string,
    status: number,
    link?: { href: string; label: string },
): Response {
    const anchor = link
        ? ` <a href="${escapeHtml(link.href)}" rel="noopener noreferrer">${escapeHtml(link.label)}</a>`
        : "";
    const body = `<main id="main" class="Z_Room"><section class="card" aria-labelledby="error-heading"><div class="head"><span class="chip"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/></svg></span><h1 id="error-heading">${escapeHtml(title)}</h1></div><p>${escapeHtml(message)}${anchor}</p></section></main>`;
    return htmlResponse(
        pageShell({ title: `${title} / iflex0x`, kind: "error", body, footer: "none" }),
        {
            kind: "error",
            status,
        },
    );
}

export function notFoundPage(): Response {
    return errorPage("not found", "this page is unavailable.", 404, {
        href: SITE_URL,
        label: "iflex0x.com",
    });
}

export function gonePage(): Response {
    return errorPage("link expired", "this link expired. ask for a fresh one:", 410, {
        href: `mailto:${CONFIG.email}`,
        label: CONFIG.email,
    });
}

export function forbiddenPage(): Response {
    return errorPage("forbidden", "this page is not available.", 403);
}

export function serverErrorPage(): Response {
    return errorPage("something broke", "try again later.", 500);
}

export function unavailablePage(): Response {
    const response = errorPage("temporarily unavailable", "try again in a minute.", 503);
    response.headers.set("Retry-After", "30");
    return response;
}

export function robotsResponse(): Response {
    return textResponse("User-agent: *\nDisallow: /\n", 200, {
        "Cache-Control": "public, max-age=3600",
    });
}
