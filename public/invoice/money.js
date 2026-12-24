// @ts-check

/** @param {unknown} value */
export function decimal(value) {
    if (typeof value !== "string" && typeof value !== "number") return null;
    const raw = String(value).trim();
    if (!/^\d+(\.\d{1,2})?$/.test(raw)) return null;
    const [whole, fraction = ""] = raw.split(".");
    const amount = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    return Number.isSafeInteger(amount) ? amount : null;
}

/**
 * @param {number} qtyHundredths
 * @param {number} rateCents
 */
export function itemAmountCents(qtyHundredths, rateCents) {
    return Math.round((qtyHundredths * rateCents) / 100);
}

/** @param {{items: {qtyHundredths: number, rateCents: number}[], discountCents: number, taxBp: number}} body */
export function computeTotals(body) {
    const subtotalCents = body.items.reduce(
        (sum, item) => sum + itemAmountCents(item.qtyHundredths, item.rateCents),
        0,
    );
    const discountCents = body.discountCents;
    const taxableCents = subtotalCents - discountCents;
    const taxCents = Number((BigInt(taxableCents) * BigInt(body.taxBp) + 5000n) / 10000n);
    return {
        subtotalCents,
        discountCents,
        taxableCents,
        taxCents,
        totalCents: taxableCents + taxCents,
    };
}

/** @param {number} cents */
export function formatUsd(cents) {
    const dollars = Math.floor(cents / 100);
    const rest = String(cents % 100).padStart(2, "0");
    const grouped = String(dollars).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return `$${grouped}.${rest}`;
}
