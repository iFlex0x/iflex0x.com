import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createTestHarness } from "wrangler";

const server = createTestHarness({
    workers: [
        {
            config: {
                name: "invoice-test",
                main: ".wrangler/invoice-test/index.js",
                compatibility_date: "2026-10-16",
                d1_databases: [
                    { binding: "INVOICES_DB", database_name: "test", database_id: "local" },
                ],
                vars: {
                    ENVIRONMENT: "dev",
                    DEV_BYPASS_ACCESS: "1",
                    ACCESS_TEAM_DOMAIN: "https://example.invalid",
                    ACCESS_AUD: "local",
                    ADMIN_EMAIL: "demo@example.invalid",
                },
            },
        },
    ],
});

const worker = server.getWorker();
const origin = "http://localhost";

before(async () => {
    await server.listen();
    await worker.applyD1Migrations("INVOICES_DB");
});
after(() => server.close());

const invoice = {
    number: "TEST-01",
    clientName: "Example Studio",
    clientLines: [],
    issuedOn: "2026-12-24",
    items: [{ title: "Poster design", qty: "1.5", rate: "80" }],
    discount: "20",
    taxRate: "25",
};

function api(path, data, method = "POST", revision) {
    return worker.fetch(`${origin}/admin/api/${path}`, {
        method,
        headers: {
            Origin: origin,
            "Sec-Fetch-Site": "same-origin",
            "X-Admin-Request": "1",
            "Content-Type": "application/json",
            ...(revision && { "X-Invoice-Revision": revision }),
        },
        body: JSON.stringify(data),
    });
}

function write(path, data, revision, method = "POST") {
    return api(`invoices${path}`, data, method, revision);
}

function create(data) {
    return write("", data);
}

async function detail(id) {
    const response = await worker.fetch(`${origin}/admin/invoice/${id}`);
    assert.equal(response.status, 200);
    const html = await response.text();
    const revision = html.match(/data-revision="([^"]+)"/)?.[1];
    assert.ok(revision, "editor must carry the revision it loaded");
    return { html, revision };
}

async function documentFor(url) {
    return worker.fetch(origin + new URL(url).pathname);
}

test("a shared invoice applies the discount before tax", async () => {
    const created = await create(invoice);
    assert.equal(created.status, 201);
    const { url } = await created.json();
    assert.equal(new URL(url).origin, origin);
    const page = await documentFor(url);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("Cache-Control"), "no-store");
    const html = await page.text();
    assert.match(html, /Example Studio/);
    assert.match(html, /Poster design/);
    assert.match(html, /\$120\.00/);
    assert.match(html, /-\$20\.00/);
    assert.match(html, /\$25\.00/);
    assert.match(html, /pay \$125\.00/);
});

test("billing stays on its own host and does not expose document URLs in metadata", async () => {
    const created = await create({ ...invoice, number: "TEST-HOST" });
    const path = new URL((await created.json()).url).pathname;
    const host = "https://invoice.iflex0x.com";
    const page = await worker.fetch(host + path);
    assert.equal(page.status, 200);
    assert.match(page.headers.get("X-Robots-Tag"), /noindex/);
    assert.match(page.headers.get("Cache-Control"), /no-store/);
    assert.ok(!(await page.text()).includes(path));
    for (const domain of ["iflex0x.com", "www.iflex0x.com", "preview.iflex0x.pages.dev"]) {
        for (const route of [path, "/admin", "/invoice/admin.js", "/admin/api/templates"]) {
            const blocked = await worker.fetch("https://" + domain + route, { redirect: "manual" });
            assert.equal(blocked.status, 404);
            assert.equal(blocked.headers.get("Location"), null);
        }
    }
    for (const route of [
        "/admin",
        "/admin/api/templates",
        "/admin/new",
        "/admin/assets/admin.js",
    ]) {
        const response = await worker.fetch(host + route);
        assert.equal(response.status, 403);
        assert.match(response.headers.get("X-Robots-Tag"), /noindex/);
    }
    assert.equal((await worker.fetch(host + "/invoice/admin.js")).status, 404);
    assert.match(await (await worker.fetch(host + "/robots.txt")).text(), /Disallow: \//);
});

test("mutations require a same-origin JSON request and an admin header", async () => {
    for (const change of [
        { Origin: "https://example.org" },
        { "Sec-Fetch-Site": "cross-site" },
        { "X-Admin-Request": "" },
        { "Content-Type": "application/jsonp" },
    ]) {
        const response = await worker.fetch(origin + "/admin/api/templates", {
            method: "POST",
            headers: {
                Origin: origin,
                "Sec-Fetch-Site": "same-origin",
                "X-Admin-Request": "1",
                "Content-Type": "application/json",
                ...change,
            },
            body: "{}",
        });
        assert.equal(response.status, 403);
    }
});

test("the invoice list separates payment history from link availability", async () => {
    const name = "Sage & Stone";
    const issuedOn = "2024-03-04";
    const issue = async (number, extra = {}) => {
        const response = await create({ ...invoice, clientName: name, issuedOn, number, ...extra });
        assert.equal(response.status, 201);
        return response.json();
    };
    const overdue = await issue("STONE-01", { dueOn: "2024-03-09" });
    const paid = await issue("STONE-02");
    await act(overdue.id, "revoke");
    await act(paid.id, "paid");
    const response = await worker.fetch(`${origin}/admin`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    const html = await response.text();
    const row = (number) => html.split("</li>").find((part) => part.includes(`#${number}`));
    const late = row("STONE-01");
    assert.match(late, /Sage &amp; Stone/);
    assert.match(late, /due 09 MAR 2024/);
    assert.match(late, /overdue/);
    assert.match(late, /link disabled/);
    assert.doesNotMatch(late, /data-copy/);
    const receipt = row("STONE-02");
    assert.match(receipt, /paid \d\d [A-Z]{3} \d{4}/);
    assert.match(receipt, /04 MAR 2024/);
    assert.ok(receipt.includes(`/admin/new?from=${paid.id}`));
    assert.ok(!html.includes(paid.url) && !html.includes(overdue.url));
});

test("search narrows the outstanding balance without counting paid, void or zero invoices", async () => {
    const { filterInvoices } = await import("../public/admin/assets/list.js");
    const entries = [
        ["North Studio", "JUL-01", "overdue", 10501],
        ["North Studio", "JUL-02", "due", 1099],
        ["North Studio", "JUL-03", "paid", 8150],
        ["North Studio", "JUL-04", "void", 3000],
        ["North Studio", "JUL-05", "no balance", 0],
        ["South Studio", "JUL-06", "due", 2450],
    ].map(([client, number, status, cents]) => ({ client, number, status, cents }));
    const matches = (term, status) =>
        filterInvoices(entries, term, status).rows.map((row) => row.number);
    assert.deepEqual(matches("  NORTH   studio ", "unpaid"), ["JUL-01", "JUL-02"]);
    assert.deepEqual(matches("north #jul-03", "all"), ["JUL-03"]);
    assert.deepEqual(matches("", "overdue"), ["JUL-01"]);
    assert.deepEqual(matches("north", "void"), ["JUL-04"]);
    assert.deepEqual(matches("south", "paid"), []);
    assert.deepEqual(
        matches("", "all"),
        entries.map((row) => row.number),
    );
    assert.equal(filterInvoices(entries, "North", "all").outstanding, 11600n);
    assert.equal(filterInvoices(entries, "", "unpaid").outstanding, 14050n);
    assert.equal(filterInvoices(entries, "", "paid").outstanding, 0n);
});

test("a duplicate invoice number is rejected", async () => {
    const data = { ...invoice, number: "TEST-02" };
    assert.equal((await create(data)).status, 201);
    assert.equal((await create(data)).status, 409);
});

test("terms use calendar dates across leap years, DST and text-only date inputs", async () => {
    const { addDaysIso, daysBetween, isDate } = await import("../public/admin/assets/dates.js");
    assert.equal(addDaysIso("2027-02-25", 14), "2027-03-11");
    assert.equal(addDaysIso("2028-02-28", 1), "2028-02-29");
    assert.equal(daysBetween("2027-03-27", "2027-03-29"), 2);
    assert.equal(daysBetween("2027-03-27", "2027-03-27"), 0);
    assert.equal(daysBetween("2027-03-27", ""), null);
    assert.equal(daysBetween("", "2027-03-27"), null);
    assert.equal(isDate("2027-02-29"), false);
    assert.equal(isDate("2027-02-2"), false);
    assert.equal(isDate("2028-02-29"), true);
    assert.equal(
        (await create({ ...invoice, number: "BAD-DATE", issuedOn: "2027-02-29" })).status,
        400,
    );
});

test("a discount larger than the subtotal cannot create an invoice", async () => {
    const data = { ...invoice, number: "TEST-03" };
    assert.equal((await create({ ...data, discount: "120.01" })).status, 400);
    assert.equal((await create(data)).status, 201);
});

test("a stale tab cannot overwrite a newer price or mark it paid", async () => {
    const data = { ...invoice, number: "TWO-TABS" };
    const { id, url } = await (await create(data)).json();
    const { revision } = await detail(id);
    const updated = { ...data, items: [{ ...invoice.items[0], rate: "100" }] };
    assert.equal((await write(`/${id}`, updated, revision, "PUT")).status, 200);
    const stale = await write(`/${id}`, { ...data, note: "old tab" }, revision, "PUT");
    assert.equal(stale.status, 409);
    assert.equal((await write(`/${id}/action`, { action: "paid" }, revision)).status, 409);
    assert.equal((await write(`/${id}`, data, null, "PUT")).status, 409);
    const html = await (await documentFor(url)).text();
    assert.match(html, /pay \$162\.50/);
    assert.doesNotMatch(html, /old tab/);
});

async function act(id, action) {
    const { revision } = await detail(id);
    const response = await write(`/${id}/action`, { action }, revision);
    assert.equal(response.status, 200, action);
    return response.json();
}

test("rotating a revoked link retires the old URL and restores sharing", async () => {
    const { id, url } = await (await create({ ...invoice, number: "LINK" })).json();
    await act(id, "revoke");
    assert.equal((await documentFor(url)).status, 410);
    const currentLink = () => worker.fetch(`${origin}/admin/api/invoices/${id}`);
    assert.equal((await currentLink()).status, 410);
    await act(id, "extend");
    assert.equal((await documentFor(url)).status, 410);
    const { url: fresh } = await act(id, "rotate");
    assert.equal((await documentFor(url)).status, 404);
    assert.equal((await documentFor(fresh)).status, 200);
    assert.equal((await (await currentLink()).json()).url, fresh);
    const { html } = await detail(id);
    assert.ok(html.includes(fresh));
    assert.ok(!html.includes(url));
    assert.doesNotMatch(html, /data-action="unrevoke"/);
});

test("a fully discounted invoice has no due or overdue wording and cannot take payment", async () => {
    const { id, url } = await (
        await create({
            ...invoice,
            number: "FREE",
            issuedOn: "2020-01-01",
            dueOn: "2020-01-02",
            discount: "120",
        })
    ).json();
    const html = await (await documentFor(url)).text();
    assert.doesNotMatch(html, /data-status="overdue"|data-status="due"|total due|pay \$|PayPal QR/);
    assert.match(html, /no payment due/);
    const editor = await detail(id);
    assert.doesNotMatch(editor.html, /data-action="paid"/);
    assert.equal((await write(`/${id}/action`, { action: "paid" }, editor.revision)).status, 400);
});

test("the public widgets reject writes without contacting a provider", async () => {
    for (const path of ["listening", "plane"]) {
        const result = await worker.fetch(`${origin}/api/${path}`, { method: "POST" });
        assert.equal(result.status, 405);
    }
});

test("restoring a voided receipt preserves the payment until explicitly reopened", async () => {
    const { id, url } = await (await create({ ...invoice, number: "PAID" })).json();
    await act(id, "paid");
    const receipt = await (await documentFor(url)).text();
    const paidDate = receipt.match(/<b>Paid<\/b> ([^<]+)/)?.[1];
    assert.ok(paidDate);
    await act(id, "void");
    const voided = await (await documentFor(url)).text();
    assert.doesNotMatch(voided, /total due|PayPal QR|pay \$/);
    await act(id, "restore");
    const restored = await (await documentFor(url)).text();
    assert.ok(restored.includes(`<b>Paid</b> ${paidDate}`));
    assert.match(restored, /total paid/);
    assert.doesNotMatch(restored, /PayPal QR|pay \$/);
    await act(id, "open");
    assert.match(await (await documentFor(url)).text(), /pay \$125\.00/);
});

test("old invoices show a verified breakdown without rewriting the original total", async () => {
    const { id, url } = await (await create({ ...invoice, number: "LEGACY" })).json();
    const { INVOICES_DB: db } = await worker.getEnv();
    await db
        .prepare("UPDATE invoices SET subtotal_cents=0, discount_cents=0, tax_cents=0 WHERE id=?")
        .bind(id)
        .run();
    const page = await (await documentFor(url)).text();
    assert.match(page, /-\$20\.00/);
    assert.match(page, /\$25\.00/);
    await db.prepare("UPDATE invoices SET total_cents=13000 WHERE id=?").bind(id).run();
    const mismatch = await (await documentFor(url)).text();
    assert.doesNotMatch(mismatch, /subtotal|PayPal QR|pay \$/);
    assert.match(mismatch, /\$130\.00/);
    assert.match((await detail(id)).html, /review the total/i);
});

test("expiry includes the last day in Copenhagen", async () => {
    const { id, url } = await (await create({ ...invoice, number: "EXPIRY" })).json();
    const { INVOICES_DB: db } = await worker.getEnv();
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Copenhagen" }).format(
        new Date(),
    );
    await db.prepare("UPDATE invoices SET expires_on=? WHERE id=?").bind(today, id).run();
    assert.equal((await documentFor(url)).status, 200);
    await db
        .prepare("UPDATE invoices SET expires_on=date(?, '-1 day') WHERE id=?")
        .bind(today, id)
        .run();
    assert.equal((await documentFor(url)).status, 410);
    await act(id, "extend");
    assert.equal((await documentFor(url)).status, 200);
});

test("a private preview rounds each line, supports Markdown and reserves no number", async () => {
    const data = {
        ...invoice,
        number: "PREVIEW",
        items: [{ title: "**Colour**", qty: "0.5", rate: "2.01" }],
        discount: "",
        taxRate: "",
    };
    const preview = await api("preview", data);
    assert.equal(preview.status, 200);
    assert.equal(preview.headers.get("Cache-Control"), "no-store");
    const { html } = await preview.json();
    assert.match(html, /<strong>Colour<\/strong>/);
    assert.match(html, /\$1\.01/);
    assert.doesNotMatch(html, /\/i\/|PayPal QR|href="https:\/\/paypal/);
    assert.equal((await create(data)).status, 201);
    assert.equal((await api("preview", { ...data, items: [] })).status, 400);
});

test("templates retain services and terms without carrying client or payment state", async () => {
    const data = {
        ...invoice,
        name: "Monthly edit",
        termsDays: 14,
        status: "paid",
        token: "private",
    };
    const saved = await api("templates", data);
    assert.equal(saved.status, 201);
    const { id } = await saved.json();
    assert.equal((await api("templates", data)).status, 409);
    const read = async () => (await worker.fetch(`${origin}/admin/api/templates`)).json();
    const templates = await read();
    const template = templates.find((t) => t.id === id);
    assert.equal(template.termsDays, 14);
    assert.equal(template.body.items[0].rateCents, 8000);
    assert.doesNotMatch(JSON.stringify(template), /Example Studio|private|paid|TEST-01|2026-12-24/);
    const changed = await api("templates", { ...data, id, name: "New name", termsDays: 30 }, "PUT");
    assert.equal(changed.status, 200);
    const next = await changed.json();
    assert.equal((await api("templates", { ...data, id }, "PUT")).status, 409);
    assert.equal((await api("templates", { id }, "DELETE")).status, 409);
    assert.equal((await read()).find((t) => t.name === "New name").termsDays, 30);
    assert.equal((await api("templates", { id: next.id }, "DELETE")).status, 200);
    assert.ok(!(await read()).some((t) => t.id === next.id));
    assert.equal((await api("templates", { ...data, items: [] })).status, 400);
    assert.equal((await api("templates", { ...data, termsDays: -1 })).status, 400);
});

test("a repeat job starts with its own number and no link or payment", async () => {
    const { id, url } = await (await create({ ...invoice, number: "REPEAT" })).json();
    await act(id, "paid");
    const page = await worker.fetch(`${origin}/admin/new?from=${id}`);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /value="Example Studio"/);
    assert.match(html, /value="Poster design"/);
    assert.doesNotMatch(html, /value="REPEAT"|data-revision=|data-action="open"/);
    assert.ok(!html.includes(url));
});

test("link state and sorting are independent of invoice balance", async () => {
    const { filterInvoices } = await import("../public/admin/assets/list.js");
    const entries = [
        ["A", "paid", "live", 500],
        ["B", "due", "revoked", 600],
        ["C", "overdue", "revoked", 750],
    ].map(([client, status, link, cents]) => ({ client, number: client, status, link, cents }));
    const result = filterInvoices(entries, "", "unpaid", "revoked", "amount");
    assert.deepEqual(
        result.rows.map((x) => x.client),
        ["C", "B"],
    );
    assert.equal(result.outstanding, 1350n);
});
