// @ts-check

/** @param {string} iso */
export function isDate(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || iso.startsWith("0000")) return false;
    const date = new Date(`${iso}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso;
}

/**
 * @param {string} issued
 * @param {string} due
 */
export function daysBetween(issued, due) {
    if (!isDate(issued) || !isDate(due)) return null;
    return (Date.parse(due) - Date.parse(issued)) / 86400000;
}

/**
 * @param {string} iso
 * @param {number} days
 */
export function addDaysIso(iso, days) {
    const date = new Date(`${iso}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().split("T")[0];
}
