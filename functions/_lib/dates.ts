import { CONFIG } from "./config";
export { addDaysIso, daysBetween, isDate } from "../../public/admin/assets/dates.js";

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

export function todayIso(now: Date = new Date()): string {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: CONFIG.timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).format(now);
}

export function formatDisplayDate(iso: string): string {
    const [year, month, day] = iso.split("-");
    return `${day} ${MONTHS[Number(month) - 1]} ${year}`;
}

export function isExpired(expiresOn: string, today: string): boolean {
    return expiresOn < today;
}

export function isOverdue(dueOn: string | null, today: string): boolean {
    return dueOn !== null && dueOn < today;
}
