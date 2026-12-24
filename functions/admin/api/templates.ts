import { jsonResponse, textResponse } from "../../_lib/http";
import { readJson } from "../../_lib/request";
import type { Env } from "../../_lib/types";
import { MAX_BODY_BYTES, parseServices } from "../../_lib/validate";

type Template = { id: string; name: string; body: string; termsDays: number | null };

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
    const db = env.INVOICES_DB;
    const method = request.method;
    if (method === "GET") {
        const rows = await db
            .prepare(
                "SELECT id, name, body, terms_days AS termsDays FROM invoice_templates ORDER BY name",
            )
            .all<Template>();
        return jsonResponse(rows.results.map((row) => ({ ...row, body: JSON.parse(row.body) })));
    }
    if (!["POST", "PUT", "DELETE"].includes(method))
        return textResponse("method not allowed", 405, { Allow: "GET, POST, PUT, DELETE" });

    const raw = await readJson(request, MAX_BODY_BYTES);
    if (!raw.ok) return raw.response;
    if (!raw.value || typeof raw.value !== "object")
        return jsonResponse({ error: "invalid template" }, 400);
    const input = raw.value as Record<string, unknown>;
    const previous = input.id;
    if (method !== "POST" && (typeof previous !== "string" || !previous))
        return jsonResponse({ error: "missing template" }, 400);
    const conflict = () =>
        jsonResponse(
            { error: "template changed or deleted. reopen the editor to get the latest version." },
            409,
        );
    if (method === "DELETE") {
        const result = await db
            .prepare("DELETE FROM invoice_templates WHERE id = ?")
            .bind(previous)
            .run();
        return result.meta.changes ? jsonResponse({ ok: true }) : conflict();
    }

    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!name || name.length > 80)
        return jsonResponse({ error: "use a name up to 80 characters" }, 400);
    const days = input.termsDays ?? null;
    if (
        days !== null &&
        (typeof days !== "number" || !Number.isInteger(days) || days < 0 || days > 365)
    )
        return jsonResponse({ error: "use terms of up to 365 days" }, 400);
    const parsed = parseServices(input);
    if (!parsed.ok) return jsonResponse({ error: parsed.error }, 400);
    // Invoices contain snapshots. A new template ID invalidates stale edits in other tabs.
    const id = crypto.randomUUID();
    const body = JSON.stringify(parsed.body);
    const statement =
        method === "POST"
            ? db
                  .prepare(
                      "INSERT INTO invoice_templates (name, body, terms_days, id) VALUES (?, ?, ?, ?)",
                  )
                  .bind(name, body, days, id)
            : db
                  .prepare(
                      "UPDATE invoice_templates SET name=?, body=?, terms_days=?, id=? WHERE id=?",
                  )
                  .bind(name, body, days, id, previous);
    try {
        const result = await statement.run();
        if (!result.meta.changes) return conflict();
        return jsonResponse({ id }, method === "POST" ? 201 : 200);
    } catch (error) {
        if (String(error).includes("UNIQUE constraint failed: invoice_templates.name"))
            return jsonResponse({ error: "a template already uses that name" }, 409);
        throw error;
    }
};
