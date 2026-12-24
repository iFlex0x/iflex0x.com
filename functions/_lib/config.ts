export const CONFIG = {
    domain: "iflex0x.com",
    invoiceHost: "invoice.iflex0x.com",
    email: "ad@iflex0x.com",
    paypalHandle: "iflex8",
    expiryDays: 90,
    timeZone: "Europe/Copenhagen",
    fromName: "iflex0x",
    fromSub: "content, design, editing",
};

export const SITE_URL = `https://${CONFIG.domain}`;
export const INVOICE_URL = `https://${CONFIG.invoiceHost}`;

/**
 * Test deployments set TEST_HOST to their own hostname. Share links and CSRF
 * checks then stay on that host; every other request keeps the production
 * invoice host.
 */
export function invoiceOrigin(env: { TEST_HOST?: string }, request: Request): string {
    const host = env.TEST_HOST;
    return host && new URL(request.url).hostname === host ? `https://${host}` : INVOICE_URL;
}

export const LIMITS = {
    number: 40,
    clientName: 80,
    clientSub: 80,
    clientLines: 5,
    clientLine: 120,
    items: 20,
    itemTitle: 120,
    itemDesc: 300,
    discountLabel: 40,
    note: 1000,
    qtyHundredths: 100000,
    rateCents: 100000000,
    taxBp: 10000,
};
