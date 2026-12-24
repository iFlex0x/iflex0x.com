export function filterInvoices(entries, query, filter) {
    const terms = query.trim().toLowerCase().split(/\s+/);
    let outstanding = 0n;
    const rows = entries.filter(({ client, number, status, cents }) => {
        const unpaid = status === "due" || status === "overdue";
        if (filter === "unpaid" ? !unpaid : filter !== "all" && status !== filter) return false;
        const text = `${client} #${number}`.toLowerCase();
        if (!terms.every((term) => text.includes(term))) return false;
        if (unpaid) outstanding += BigInt(cents);
        return true;
    });
    return { rows, outstanding };
}

export function setupList(filters) {
    const search = filters.querySelector("#find-invoice");
    const status = filters.querySelector("#payment-filter");
    const reset = filters.querySelector("#reset-filters");
    const results = filters.querySelector("#results");
    const list = document.querySelector(".ledger");
    const entries = [...list.children].map((row) => ({
        row,
        client: row.querySelector(".list-client strong").textContent,
        number: row.querySelector(".list-number").textContent.slice(1),
        status: row.querySelector("[data-status]").dataset.status,
        cents: row.dataset.cents,
    }));

    function update() {
        const { rows, outstanding } = filterInvoices(entries, search.value, status.value);
        const visible = new Set(rows);
        for (const entry of entries) entry.row.hidden = !visible.has(entry);
        list.hidden = !rows.length;
        reset.hidden = !search.value && status.value === "all";
        results.value = rows.length
            ? `${rows.length} invoice${rows.length === 1 ? "" : "s"}`
            : "no matching invoices";
        if (outstanding) {
            const dollars = (outstanding / 100n).toLocaleString("en-US");
            const cents = String(outstanding % 100n).padStart(2, "0");
            results.value += ` · $${dollars}.${cents} unpaid`;
        }
    }
    search.addEventListener("input", update);
    status.addEventListener("change", update);
    reset.addEventListener("click", () => {
        search.value = "";
        status.value = "all";
        update();
        search.focus();
    });
    window.addEventListener("pageshow", update);
    filters.hidden = false;
    update();
}
