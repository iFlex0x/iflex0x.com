import { availableActions } from "./actions";
import { formatDisplayDate } from "./dates";
import { invoiceBreakdown, type Client } from "./db";
import { renderEditor } from "./editor";
import { escapeHtml } from "./html";
import { renderDocument } from "./invoice-page";
import { pageShell } from "./layout";
import { formatUsd } from "./money";
import { linkState, shownStatus } from "./status";
import type { InvoiceListRow, InvoiceRow } from "./types";
import { statusTag } from "./ui";

function admin(title: string, nonce: string, content: string, revision?: string) {
    return pageShell({
        title: `${title} / iflex0x`,
        nonce,
        kind: "admin",
        footer: "site",
        body: `<main id="main" class="admin"${revision ? ` data-revision="${escapeHtml(revision)}"` : ""}>
            <p id="msg" role="status" tabindex="-1"></p>${content}</main>`,
        head: `<link rel="stylesheet" href="/invoice/invoice.css?v=2">
        <link rel="stylesheet" href="/invoice/admin.css?v=2">
        <script type="module" src="/invoice/admin.js?v=2"></script>`,
    });
}

const back = `<a class="back" href="/admin">&larr; invoices</a>`;

export function renderAdminNew(opts: {
    nonce: string;
    defaultNumber: string;
    today: string;
    source: InvoiceRow | null;
    clients: Client[];
}) {
    const { source, clients, today, defaultNumber, nonce } = opts;
    return admin(
        "new invoice",
        nonce,
        `<header class="page-head">
        <div>${back}<h1>new invoice</h1></div>
        ${source ? `<span class="hint">based on #${escapeHtml(source.number)}</span>` : ""}
    </header>${renderEditor({ number: defaultNumber, issued: today, source, clients })}`,
    );
}

function listRow(row: InvoiceListRow, today: string) {
    const state = linkState(row, today);
    const status = shownStatus(row, today);
    const number = escapeHtml(row.number);
    const issued = formatDisplayDate(row.issued_on);
    let date = "";
    if (status === "paid" && row.paid_on) date = `paid ${formatDisplayDate(row.paid_on)}`;
    if (status === "due" || status === "overdue")
        date = row.due_on ? `due ${formatDisplayDate(row.due_on)}` : "due on receipt";
    const expiry = formatDisplayDate(row.expires_on);
    const link =
        state === "revoked"
            ? "link disabled"
            : state === "expired"
              ? `link expired ${expiry}`
              : `link expires ${expiry}`;
    return `<li class="list-row" data-cents="${row.total_cents}">
        <a class="list-main" href="/admin/invoice/${row.id}">
            <span class="list-client"><strong>${escapeHtml(row.client_name)}</strong>
                <span class="hint"><span class="list-number">#${number}</span> · ${issued}</span>
            </span>
            <span class="list-dates">${date ? `<span>${date}</span>` : ""}<span class="hint">${link}</span></span>
            <span class="list-amount"><strong>${formatUsd(row.total_cents)}</strong>${statusTag(status)}</span>
        </a>
        <div class="list-actions">
                ${state === "live" ? `<button hidden data-copy="${row.id}" aria-label="copy link for #${number}">copy link</button>` : `<a href="/admin/invoice/${row.id}#sharing" aria-label="manage link for #${number}">link settings</a>`}
            <a href="/admin/new?from=${row.id}" aria-label="duplicate #${number}">duplicate</a>
        </div>
    </li>`;
}

export function renderAdminList(
    rows: InvoiceListRow[],
    opts: { nonce: string; today: string; email: string; origin: string },
) {
    const content = rows.length
        ? `<div id="filters" hidden>
        <input type="search" id="find-invoice" placeholder="client or invoice number" aria-label="search invoices" autocomplete="off" spellcheck="false">
        <select id="payment-filter" aria-label="payment status">
            <option value="all">all invoices</option>
            <option value="unpaid">unpaid</option>
            <option value="overdue">overdue</option>
            <option value="paid">paid</option>
            <option value="void">void</option>
            <option value="no balance">no balance</option>
        </select>
        <button type="button" id="reset-filters" hidden>clear</button>
        <output id="results" for="find-invoice payment-filter"></output>
    </div>
    <ul class="ledger" aria-label="invoices">${rows.map((row) => listRow(row, opts.today)).join("")}</ul>
    <dialog id="copy-dialog" aria-label="copy invoice link">
        <label>copy this invoice link<input readonly></label>
        <form method="dialog"><button class="btn-secondary">done</button></form>
    </dialog>`
        : `<p class="empty">no invoices yet.</p>`;
    return admin(
        "invoices",
        opts.nonce,
        `<header class="page-head">
        <div><h1>invoices</h1><span class="hint">${escapeHtml(opts.email)} · <a href="${escapeHtml(opts.origin)}/cdn-cgi/access/logout">sign out</a></span></div>
        <a class="btn" href="/admin/new">+ new invoice</a>
    </header>
    ${content}`,
    );
}

export function renderAdminDetail(
    row: InvoiceRow,
    opts: { nonce: string; today: string; origin: string },
) {
    const state = linkState(row, opts.today);
    const expiry = formatDisplayDate(row.expires_on);
    const note =
        state === "revoked"
            ? `disabled · ${row.expires_on < opts.today ? "also expired" : `expires ${expiry}`}`
            : state === "expired"
              ? `expired ${expiry}`
              : `valid through ${expiry}`;
    const primary: string[] = [];
    const settings: string[] = [];
    for (const { action, label } of availableActions(row)) {
        const danger = ["void", "revoke", "rotate"].includes(action);
        const button = `<button hidden class="${danger ? "btn-danger" : "btn-secondary"}" type="button" data-action="${action}">${label}</button>`;
        if (action === "paid" || action === "restore") primary.push(button);
        else settings.push(button);
    }
    const number = escapeHtml(row.number);
    const url = `${escapeHtml(opts.origin)}/i/${escapeHtml(row.token)}`;
    return admin(
        `invoice #${row.number}`,
        opts.nonce,
        `<header class="page-head">
        <div>${back}<h1>${escapeHtml(row.client_name)}</h1>
        <span class="hint">#${number} · ${formatUsd(row.total_cents)}</span> ${statusTag(shownStatus(row, opts.today))}</div>
        <div class="page-actions">${primary.join("")}<a class="btn-secondary" href="/admin/new?from=${row.id}">duplicate</a></div>
    </header>
    ${invoiceBreakdown(row) ? "" : `<p role="alert">please review the total. the stored amount differs from the line items.</p>`}
    <section id="sharing" class="sharing" data-id="${row.id}" aria-label="sharing and payment">
        <div class="link-row">
            <input id="invoice-link" aria-label="invoice link" readonly value="${state === "live" ? url : ""}" placeholder="link ${state}">
            <button hidden class="btn-secondary" data-copy="${row.id}" ${state === "live" ? "" : "disabled"}>copy link</button>
            ${state === "live" ? `<a class="btn-secondary" target="_blank" rel="noopener noreferrer" href="/i/${escapeHtml(row.token)}">view</a>` : ""}
        </div>
        <div class="share-settings">
            <span class="hint">${note}</span>
            <details hidden ${state !== "live" ? "open" : ""}>
                <summary>more actions</summary>
                <div class="actions">${settings.join("")}</div>
            </details>
        </div>
    </section>
    ${row.status === "open" ? renderEditor({ number: row.number, issued: row.issued_on, source: row, editing: true }) : `<div class="doc">${renderDocument(row, opts.today, true)}</div>`}`,
        row.updated_at,
    );
}
