import type { ActionState } from "./actions";
import { computeTotals, type InvoiceBody } from "./money";
import type { InvoiceListRow, InvoiceRow } from "./types";
import type { NormalizedInvoice } from "./validate";

export function invoiceFields(input: NormalizedInvoice) {
    return {
        number: input.number,
        client_name: input.clientName,
        client_sub: input.clientSub,
        client_lines: JSON.stringify(input.clientLines),
        issued_on: input.issuedOn,
        due_on: input.dueOn,
        body: JSON.stringify(input.body),
        subtotal_cents: input.totals.subtotalCents,
        discount_cents: input.totals.discountCents,
        tax_cents: input.totals.taxCents,
        total_cents: input.totals.totalCents,
    };
}

export type InvoiceDocument = ReturnType<typeof invoiceFields> &
    Pick<InvoiceRow, "paid_on" | "status">;

export type NewInvoiceRow = ReturnType<typeof invoiceFields> & {
    id: string;
    token: string;
    expires_on: string;
    created_at: string;
};

export type InvoiceUpdate = ReturnType<typeof invoiceFields> & {
    updated_at: string;
};

export type ActionPatch = ActionState & { updated_at: string };

// A second write in the same millisecond must invalidate the first revision.
export function nextRevision(previous: string): string {
    return new Date(Math.max(Date.now(), Date.parse(previous) + 1)).toISOString();
}

const ROW_COLUMNS =
    "id, token, number, client_name, client_sub, client_lines, issued_on, due_on, status, paid_on, expires_on, revoked_at, body, subtotal_cents, discount_cents, tax_cents, total_cents, created_at, updated_at";

const LIST_COLUMNS =
    "id, number, client_name, issued_on, status, due_on, paid_on, expires_on, revoked_at, total_cents";

export function isUniqueNumberError(error: unknown): boolean {
    return String(error).includes("UNIQUE constraint failed: invoices.number");
}

export function parseBody(row: { body: string }): InvoiceBody {
    const parsed: unknown = JSON.parse(row.body);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        throw new Error("invalid invoice body");
    return parsed as InvoiceBody;
}

export function parseLines(row: { client_lines: string }): string[] {
    const parsed: unknown = JSON.parse(row.client_lines);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((line): line is string => typeof line === "string");
}

export function invoiceBreakdown(row: InvoiceDocument, body = parseBody(row)) {
    const totals = computeTotals(body);
    if (totals.totalCents !== row.total_cents) return null;
    // Rows issued before migration 0003 have no stored breakdown.
    if (row.subtotal_cents === 0 && row.discount_cents === 0 && row.tax_cents === 0) return totals;
    if (
        row.subtotal_cents !== totals.subtotalCents ||
        row.discount_cents !== totals.discountCents ||
        row.tax_cents !== totals.taxCents
    )
        return null;
    return totals;
}

export async function getByToken(db: D1Database, token: string): Promise<InvoiceRow | null> {
    return db
        .prepare(`SELECT ${ROW_COLUMNS} FROM invoices WHERE token = ?`)
        .bind(token)
        .first<InvoiceRow>();
}

export async function getById(db: D1Database, id: string): Promise<InvoiceRow | null> {
    return db
        .prepare(`SELECT ${ROW_COLUMNS} FROM invoices WHERE id = ?`)
        .bind(id)
        .first<InvoiceRow>();
}

export async function listInvoices(db: D1Database): Promise<InvoiceListRow[]> {
    const result = await db
        .prepare(`SELECT ${LIST_COLUMNS} FROM invoices ORDER BY created_at DESC`)
        .all<InvoiceListRow>();
    return result.results;
}

export type Client = Pick<InvoiceRow, "client_name" | "client_sub" | "client_lines">;

export async function recentClients(db: D1Database): Promise<Client[]> {
    const rows = await db
        .prepare(
            `SELECT client_name, client_sub, client_lines FROM (
            SELECT client_name, client_sub, client_lines, created_at,
                   ROW_NUMBER() OVER (PARTITION BY client_name ORDER BY created_at DESC, id) AS position
            FROM invoices
        ) WHERE position=1 ORDER BY created_at DESC LIMIT 20`,
        )
        .all<Client>();
    return rows.results;
}

export async function nextNumber(db: D1Database, today: string): Promise<string> {
    const prefix = `${today.slice(0, 4)}-${today.slice(5, 7)}${today.slice(8, 10)}-`;
    const result = await db
        .prepare("SELECT number FROM invoices WHERE number LIKE ?")
        .bind(`${prefix}%`)
        .all<{ number: string }>();
    let max = 0;
    for (const row of result.results) {
        if (!row.number.startsWith(prefix)) continue;
        const suffix = row.number.slice(prefix.length);
        const seq = Number(suffix);
        if (/^\d+$/.test(suffix) && Number.isSafeInteger(seq + 1) && seq > max) max = seq;
    }
    return `${prefix}${String(max + 1).padStart(2, "0")}`;
}

export async function insertInvoice(db: D1Database, row: NewInvoiceRow): Promise<void> {
    await db
        .prepare(
            `INSERT INTO invoices
                (id, token, number, client_name, client_sub, client_lines, issued_on, due_on,
                 status, paid_on, expires_on, revoked_at, body, subtotal_cents, discount_cents,
                 tax_cents, total_cents, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', NULL, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
            row.id,
            row.token,
            row.number,
            row.client_name,
            row.client_sub,
            row.client_lines,
            row.issued_on,
            row.due_on,
            row.expires_on,
            row.body,
            row.subtotal_cents,
            row.discount_cents,
            row.tax_cents,
            row.total_cents,
            row.created_at,
            row.created_at,
        )
        .run();
}

export async function updateInvoice(
    db: D1Database,
    id: string,
    row: InvoiceUpdate,
    expectedUpdatedAt: string,
): Promise<boolean> {
    const result = await db
        .prepare(
            `UPDATE invoices
             SET number = ?, client_name = ?, client_sub = ?, client_lines = ?, issued_on = ?,
                 due_on = ?, body = ?, subtotal_cents = ?, discount_cents = ?, tax_cents = ?,
                 total_cents = ?, updated_at = ?
             WHERE id = ? AND status = 'open' AND updated_at = ?`,
        )
        .bind(
            row.number,
            row.client_name,
            row.client_sub,
            row.client_lines,
            row.issued_on,
            row.due_on,
            row.body,
            row.subtotal_cents,
            row.discount_cents,
            row.tax_cents,
            row.total_cents,
            row.updated_at,
            id,
            expectedUpdatedAt,
        )
        .run();
    return result.meta.changes > 0;
}

export async function updateAction(
    db: D1Database,
    id: string,
    patch: ActionPatch,
    previous: { status: string; updated_at: string },
): Promise<boolean> {
    const result = await db
        .prepare(
            `UPDATE invoices
             SET status = ?, paid_on = ?, expires_on = ?, revoked_at = ?, token = COALESCE(?, token), updated_at = ?
             WHERE id = ? AND status = ? AND updated_at = ?`,
        )
        .bind(
            patch.status,
            patch.paid_on,
            patch.expires_on,
            patch.revoked_at,
            patch.token ?? null,
            patch.updated_at,
            id,
            previous.status,
            previous.updated_at,
        )
        .run();
    return result.meta.changes > 0;
}
