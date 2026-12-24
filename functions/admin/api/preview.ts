import { todayIso } from "../../_lib/dates";
import { invoiceFields } from "../../_lib/db";
import { jsonResponse } from "../../_lib/http";
import { renderDocument } from "../../_lib/invoice-page";
import { readJson } from "../../_lib/request";
import type { Env } from "../../_lib/types";
import { MAX_BODY_BYTES, parseInvoicePayload } from "../../_lib/validate";

export const onRequestPost: PagesFunction<Env> = async ({ request }) => {
    const raw = await readJson(request, MAX_BODY_BYTES);
    if (!raw.ok) return raw.response;
    const parsed = parseInvoicePayload(raw.value);
    if (!parsed.ok) return jsonResponse({ error: parsed.error }, 400);
    const html = renderDocument(
        { ...invoiceFields(parsed.value), status: "open", paid_on: null },
        todayIso(),
        true,
    );
    return jsonResponse({ html });
};
