function usd(cents) {
    return (
        "$" + (cents / 100n).toLocaleString("en-US") + "." + String(cents % 100n).padStart(2, "0")
    );
}

export function filterInvoices(entries, query, filter, link = "all", sort = "new") {
    const terms = query.trim().toLowerCase().split(/\s+/);
    let outstanding = 0n;
    const rows = entries.filter((entry) => {
        const { client, number, status, cents } = entry;
        const unpaid = status === "due" || status === "overdue";
        if (link !== "all" && link !== entry.link) return false;
        if (filter === "unpaid" ? !unpaid : filter !== "all" && status !== filter) return false;
        const text = `${client} #${number}`.toLowerCase();
        if (!terms.every((term) => text.includes(term))) return false;
        if (unpaid) outstanding += BigInt(cents);
        return true;
    });
    if (sort === "client") rows.sort((a, b) => a.client.localeCompare(b.client));
    if (sort === "amount") rows.sort((a, b) => Number(b.cents) - Number(a.cents));
    if (sort === "due") rows.sort((a, b) => a.due.localeCompare(b.due));
    return { rows, outstanding };
}

export function setupList(filters) {
    const search = filters.querySelector("#find-invoice");
    const status = filters.querySelector("#payment-filter");
    const link = filters.querySelector("#link-filter");
    const sort = filters.querySelector("#sort");
    const reset = filters.querySelector("#reset-filters");
    const results = filters.querySelector("#results");
    const list = document.querySelector(".ledger");
    const overview = document.querySelector(".overview");
    const metrics = [...overview.querySelectorAll("button")];
    const entries = [...list.children].map((row) => ({
        row,
        client: row.querySelector(".list-client strong").textContent,
        number: row.querySelector(".list-number").textContent.slice(1),
        status: row.querySelector("[data-status]").dataset.status,
        cents: row.dataset.cents,
        link: row.dataset.link,
        due: row.dataset.due,
    }));
    function count(n) {
        return n === 1 ? "1 invoice" : n + " invoices";
    }
    for (const button of metrics) {
        const key = button.dataset.filter;
        const { rows } = filterInvoices(entries, "", key);
        button.querySelector("strong").textContent = usd(
            rows.reduce((sum, row) => sum + BigInt(row.cents), 0n),
        );
        button.querySelector("small").textContent = count(rows.length);
        button.onclick = () => {
            status.value = status.value === key ? "all" : key;
            update();
        };
    }
    function update() {
        const { rows, outstanding } = filterInvoices(
            entries,
            search.value,
            status.value,
            link.value,
            sort.value,
        );
        for (const button of metrics)
            button.setAttribute("aria-pressed", String(button.dataset.filter === status.value));
        list.replaceChildren(...rows.map(({ row }) => row));
        list.hidden = !rows.length;
        reset.hidden =
            !search.value && status.value === "all" && link.value === "all" && sort.value === "new";
        results.value = rows.length ? count(rows.length) : "no matching invoices";
        if (outstanding) results.value += " · " + usd(outstanding) + " unpaid";
    }
    filters.addEventListener("input", update);
    reset.onclick = () => {
        search.value = "";
        status.value = link.value = "all";
        sort.value = "new";
        update();
        search.focus();
    };
    window.addEventListener("pageshow", update);
    filters.hidden = overview.hidden = false;
    update();
}
