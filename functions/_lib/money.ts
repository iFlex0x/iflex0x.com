import { computeTotals } from "../../public/admin/assets/money.js";

export type ItemInput = {
    title: string;
    desc: string;
    qtyHundredths: number;
    rateCents: number;
};

export type InvoiceBody = {
    items: ItemInput[];
    discountCents: number;
    discountLabel: string;
    taxBp: number;
    note: string;
};

export {
    computeTotals,
    itemAmountCents,
    formatUsd,
    decimal,
} from "../../public/admin/assets/money.js";
export type Totals = ReturnType<typeof computeTotals>;

export function formatNumber(hundredths: number): string {
    return (hundredths / 100).toFixed(2).replace(/\.?0+$/, "");
}
