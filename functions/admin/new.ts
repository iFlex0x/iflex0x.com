import { getById, nextNumber, recentClients } from "../_lib/db";
import { notFoundPage, serverErrorPage } from "../_lib/layout";
import { renderAdminNew } from "../_lib/admin-page";
import { htmlResponse, makeNonce, textResponse } from "../_lib/http";
import { todayIso } from "../_lib/dates";
import type { Env } from "../_lib/types";

export const onRequestGet: PagesFunction<Env> = async (ctx) => {
    const db = ctx.env.INVOICES_DB;
    const from = new URL(ctx.request.url).searchParams.get("from");
    const today = todayIso();
    try {
        const [defaultNumber, clients, source] = await Promise.all([
            nextNumber(db, today),
            recentClients(db),
            from ? getById(db, from) : null,
        ]);
        if (from && !source) return notFoundPage();
        const nonce = makeNonce();
        const html = renderAdminNew({ nonce, defaultNumber, today, clients, source });
        return htmlResponse(html, { kind: "admin", nonce });
    } catch (error) {
        console.error("new invoice failed", error);
        return serverErrorPage();
    }
};

export const onRequest: PagesFunction<Env> = async () =>
    textResponse("method not allowed", 405, { Allow: "GET" });
