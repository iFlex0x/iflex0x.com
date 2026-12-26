import { chip } from "./ui";
import { LIMITS } from "./config";
import { addDaysIso, daysBetween } from "./dates";
import { parseBody, parseLines, type Client } from "./db";
import { escapeHtml } from "./html";
import { formatNumber, type ItemInput } from "./money";
import type { InvoiceRow } from "./types";

type Editor = {
    number: string;
    issued: string;
    source: InvoiceRow | null;
    clients?: Client[];
    editing?: boolean;
};

function itemRow(item?: ItemInput): string {
    return `<div class="service" data-item>
        <div class="service-name">
            <input name="title" aria-label="service" placeholder="what did you make?" required maxlength="${LIMITS.itemTitle}" value="${escapeHtml(item?.title ?? "")}">
            <input name="desc" aria-label="description" placeholder="add a description" maxlength="${LIMITS.itemDesc}" value="${escapeHtml(item?.desc ?? "")}">
        </div>
        <label><span>qty</span><input name="qty" aria-label="quantity" inputmode="decimal" required value="${item ? formatNumber(item.qtyHundredths) : "1"}"></label>
        <label><span>rate ($)</span><input name="rate" aria-label="rate in dollars" inputmode="decimal" required placeholder="0.00" value="${item ? (item.rateCents / 100).toFixed(2) : ""}"></label>
        <output aria-label="line amount"></output>
        <div class="item-tools">
        <button type="button" data-clone aria-label="duplicate item" title="Duplicate item"><svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><rect x="8" y="8" width="13" height="13" rx="3"/><path d="M5 16H3V5a2 2 0 0 1 2-2h11v2"/></svg></button>
        <button type="button" data-remove aria-label="remove item" title="Remove item">&times;</button></div>
    </div>`;
}

function clientPicker(clients: Client[]) {
    if (!clients.length) return "";
    return `<select id="recent" aria-label="recent clients">
        <option value="">recent clients</option>
        ${clients.map((client) => `<option value="${escapeHtml(client.client_name)}" data-sub="${escapeHtml(client.client_sub)}" data-lines="${escapeHtml(parseLines(client).join("\n"))}">${escapeHtml(client.client_name)}</option>`).join("")}
    </select>`;
}

export function renderEditor({
    number,
    issued,
    source,
    editing = false,
    clients = [],
}: Editor): string {
    const body = source && parseBody(source);
    const lines = source ? parseLines(source).join("\n") : "";
    const terms = source?.due_on ? daysBetween(source.issued_on, source.due_on) : null;
    const due = editing ? (source?.due_on ?? "") : terms === null ? "" : addDaysIso(issued, terms);
    const hasExtras = !!(body?.discountCents || body?.taxBp || body?.discountLabel);
    return `<form id="invoice-form" method="post" class="editor" ${editing && source ? `data-id="${source.id}"` : ""} data-limits="${escapeHtml(JSON.stringify(LIMITS))}">
        <fieldset id="sheet" disabled>
            <div class="template-bar">
                <select id="templates" aria-label="apply a template" disabled><option>templates</option></select>
                <button class="text-btn" type="button" id="save-template">save as template</button>
                <button class="text-btn" type="button" id="edit-template" hidden>update template</button>
                <span class="hint" id="template-status" role="status"></span>
            </div>
            <div class="paper">
                ${chip("user", "client &amp; terms")}<div class="parties">
                    <div>
                        <div class="section-label"><label for="client">bill to</label>${clientPicker(clients)}</div>
                        <input id="client" name="clientName" placeholder="client or company" required maxlength="${LIMITS.clientName}" value="${escapeHtml(source?.client_name ?? "")}">
                        <details id="contact" ${lines || source?.client_sub ? "open" : ""}>
                            <summary>contact &amp; address</summary>
                            <input name="clientSub" aria-label="contact or department" placeholder="contact or department" maxlength="${LIMITS.clientSub}" value="${escapeHtml(source?.client_sub ?? "")}">
                            <textarea name="clientLines" aria-label="address and contact details" rows="3" placeholder="address, email or tax ID&#10;up to ${LIMITS.clientLines} lines" maxlength="${LIMITS.clientLines * (LIMITS.clientLine + 1) - 1}">${escapeHtml(lines)}</textarea>
                        </details>
                    </div>
                    <div class="metadata">
                        <label>invoice #<input name="number" required maxlength="${LIMITS.number}" value="${escapeHtml(number)}"></label>
                        <label>issued<input name="issuedOn" type="date" placeholder="YYYY-MM-DD" required value="${escapeHtml(issued)}"></label>
                        <label>due<input name="dueOn" type="date" placeholder="YYYY-MM-DD" value="${escapeHtml(due)}"></label>
                        <div class="terms" aria-label="payment terms">
                            <button type="button" data-days="">on receipt</button>
                            ${[7, 14, 30].map((d) => `<button type="button" data-days="${d}">${d}d</button>`).join("")}
                        </div>
                    </div>
                </div>
                <div class="services">${chip("list", "line items")}
                    <div class="service columns" aria-hidden="true"><span>work</span><span>qty</span><span>rate ($)</span><span>amount</span></div>
                    <div id="items">${body ? body.items.map(itemRow).join("") : itemRow()}</div>
                    <template id="item-template">${itemRow()}</template>
                    <button class="text-btn" type="button" id="add-item">+ add item</button>
                </div>
                <div class="summary-grid">
                    <label class="notes-field">note to client
                        <textarea name="note" rows="4" maxlength="${LIMITS.note}" placeholder="delivery links, credits or a quick thank you">${escapeHtml(body?.note ?? "")}</textarea>
                        <span class="hint">supports **bold**, *italics* and [links](https://…)</span>
                    </label>
                    <div class="calculation">
                        <div>subtotal <output id="subtotal"></output></div>
                        <details id="extras" ${hasExtras ? "open" : ""}>
                            <summary>discount &amp; tax</summary>
                            <label>discount ($)<input name="discount" inputmode="decimal" placeholder="0.00" value="${body?.discountCents ? formatNumber(body.discountCents) : ""}"></label>
                            <label>discount name<input name="discountLabel" placeholder="(optional)" maxlength="${LIMITS.discountLabel}" value="${escapeHtml(body?.discountLabel ?? "")}"></label>
                            <label>tax (%)<input name="taxRate" inputmode="decimal" placeholder="0" value="${body?.taxBp ? formatNumber(body.taxBp) : ""}"></label>
                        </details>
                        <div hidden>discount <output id="discount-amount"></output></div>
                        <div hidden>tax <output id="tax-amount"></output></div>
                    </div>
                </div>
            </div>
            <div class="save-bar">
                <div><span>total · USD</span><output id="total" aria-live="polite"></output></div>
                <span id="changes" role="status"></span>
                <button class="btn-secondary" type="button" id="preview">preview</button>
                <button class="btn" type="submit">${editing ? "save changes" : "create invoice"}</button>
            </div>
        </fieldset>
        <p id="editor-loading" role="status">waiting for the editor. if it doesn't load, enable JavaScript and refresh.</p>
    </form>
    <dialog id="preview-dialog" aria-label="invoice preview">
        <div class="dialog-head">preview · payments disabled<button type="button" class="btn-secondary" data-close>back to editing</button></div>
        <div class="doc"></div>
    </dialog>
    <dialog id="template-dialog" aria-labelledby="template-heading">
        <form id="template-form" method="post">
            <h2 id="template-heading">save template</h2>
            <p>includes items, payment terms, discount, tax and notes. check notes for client details first.</p>
            <label>template name<input name="name" required maxlength="80" autofocus placeholder="monthly editing"></label>
            <p role="alert"></p>
            <div class="page-actions">
                <button type="button" id="delete-template" class="btn-danger">delete</button>
                <button type="button" class="btn-secondary" data-close>cancel</button>
                <button class="btn" type="submit">save</button>
            </div>
        </form>
    </dialog>`;
}
