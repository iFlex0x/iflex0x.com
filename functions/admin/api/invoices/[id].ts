import {
    getById,
    invoiceFields,
    isUniqueNumberError,
    nextRevision,
    updateInvoice,
} from "../../../_lib/db";
import { parseInvoicePayload, MAX_BODY_BYTES } from "../../../_lib/validate";
import { readJson } from "../../../_lib/request";
import { jsonResponse, textResponse } from "../../../_lib/http";
import type { Env } from "../../../_lib/types";
import { invoiceOrigin } from "../../../_lib/config";
import { todayIso } from "../../../_lib/dates";
import { linkState } from "../../../_lib/status";

export const onRequestGet: PagesFunction<Env> = async (ctx) => {
    const row = await getById(ctx.env.INVOICES_DB, String(ctx.params.id));
    if (!row) return jsonResponse({ error: "invoice not found" }, 404);
    const state = linkState(row, todayIso());
    if (state !== "live")
        return jsonResponse({ error: `link ${state}. refresh to manage sharing.` }, 410);
    return jsonResponse({
        url: `${invoiceOrigin(ctx.env, ctx.request)}/i/${row.token}`,
        revision: row.updated_at,
    });
};

export const onRequestPut: PagesFunction<Env> = async (ctx) => {
    const id = String(ctx.params.id);

    const raw = await readJson(ctx.request, MAX_BODY_BYTES);
    if (!raw.ok) return raw.response;

    const parsed = parseInvoicePayload(raw.value);
    if (!parsed.ok) return jsonResponse({ error: parsed.error }, 400);

    const current = await getById(ctx.env.INVOICES_DB, id);
    if (!current) return jsonResponse({ error: "not found" }, 404);
    if (ctx.request.headers.get("X-Invoice-Revision") !== current.updated_at)
        return jsonResponse({ error: "invoice changed, reload" }, 409);
    if (current.status !== "open") return jsonResponse({ error: "invoice is not open" }, 409);

    try {
        const updated = await updateInvoice(
            ctx.env.INVOICES_DB,
            id,
            {
                ...invoiceFields(parsed.value),
                updated_at: nextRevision(current.updated_at),
            },
            current.updated_at,
        );
        if (!updated) return jsonResponse({ error: "invoice changed, reload" }, 409);
        return jsonResponse({ ok: true, id });
    } catch (error) {
        if (isUniqueNumberError(error)) return jsonResponse({ error: "number already used" }, 409);
        console.error("invoice update failed", error);
        return jsonResponse({ error: "update failed" }, 500);
    }
};

export const onRequest: PagesFunction<Env> = async () =>
    textResponse("method not allowed", 405, { Allow: "GET, PUT" });
