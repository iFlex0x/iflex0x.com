import { computeTotals, decimal, formatUsd, itemAmountCents } from "./money.js";
import { setupTemplates } from "./templates.js";
import { addDaysIso, daysBetween, isDate } from "./dates.js";

export function setupEditor(form, { request, say, save }) {
    const fields = form.elements;
    const limits = JSON.parse(form.dataset.limits);
    const items = document.getElementById("items");
    const add = document.getElementById("add-item");
    const template = document.getElementById("item-template");
    const preview = document.getElementById("preview-dialog");
    const extras = document.getElementById("extras");
    const rows = () => [...items.querySelectorAll("[data-item]")];
    const field = (row, name) => row.querySelector(`[name="${name}"]`);

    function values() {
        return {
            number: fields.number.value.trim(),
            clientName: fields.clientName.value.trim(),
            clientSub: fields.clientSub.value.trim(),
            clientLines: fields.clientLines.value
                .split("\n")
                .map((line) => line.trim())
                .filter(Boolean),
            issuedOn: fields.issuedOn.value,
            dueOn: fields.dueOn.value || null,
            items: rows().map((row) => ({
                title: field(row, "title").value.trim(),
                desc: field(row, "desc").value.trim(),
                qty: field(row, "qty").value,
                rate: field(row, "rate").value,
            })),
            discount: fields.discount.value,
            discountLabel: fields.discountLabel.value,
            taxRate: fields.taxRate.value,
            note: fields.note.value,
        };
    }

    const original = JSON.stringify(values());
    const changed = () => say("");

    function amount(input, max, min = 0) {
        const value = decimal(input.value || (input.required ? "" : "0"));
        const valid = value !== null && value >= min && value <= max;
        input.setCustomValidity(
            valid ? "" : `enter ${min / 100} to ${max / 100}, with up to two decimals`,
        );
        return valid ? value : null;
    }

    function renderAmount(id, value, optional = false) {
        const output = document.getElementById(id);
        output.value =
            value === null ? "–" : `${value < 0 ? "-" : ""}${formatUsd(Math.abs(value))}`;
        if (optional) output.parentElement.hidden = !value;
    }

    function update() {
        const list = rows();
        add.disabled = list.length >= limits.items;
        const lines = [];
        list.forEach((row, index) => {
            const remove = row.querySelector("[data-remove]");
            const clone = row.querySelector("[data-clone]");
            clone.disabled = list.length >= limits.items;
            clone.setAttribute("aria-label", `duplicate item ${index + 1}`);
            remove.disabled = list.length === 1;
            remove.setAttribute("aria-label", `remove item ${index + 1}`);
            const title = field(row, "title");
            title.setCustomValidity(title.value.trim() ? "" : `name item ${index + 1}`);
            const qtyHundredths = amount(field(row, "qty"), limits.qtyHundredths, 1);
            const rateCents = amount(field(row, "rate"), limits.rateCents);
            const output = row.querySelector("output");
            if (qtyHundredths === null || rateCents === null) {
                output.value = "–";
                return;
            }
            lines.push({ qtyHundredths, rateCents });
            output.value = formatUsd(itemAmountCents(qtyHundredths, rateCents));
        });
        const discountCents = amount(fields.discount, Number.MAX_SAFE_INTEGER);
        const taxBp = amount(fields.taxRate, limits.taxBp);
        const totals = computeTotals({
            items: lines,
            discountCents: discountCents ?? 0,
            taxBp: taxBp ?? 0,
        });
        const complete = lines.length === list.length;
        if (complete && discountCents > totals.subtotalCents)
            fields.discount.setCustomValidity("discount exceeds the subtotal");
        const valid = complete && fields.discount.validity.valid && fields.taxRate.validity.valid;
        renderAmount("subtotal", complete ? totals.subtotalCents : null);
        renderAmount("discount-amount", -totals.discountCents, true);
        renderAmount("tax-amount", valid ? totals.taxCents : null, true);
        renderAmount("total", valid ? totals.totalCents : null);
        const issued = fields.issuedOn.value;
        const due = fields.dueOn.value;
        fields.issuedOn.setCustomValidity(
            isDate(issued) ? "" : "enter an issue date as YYYY-MM-DD",
        );
        fields.dueOn.min = issued;
        fields.dueOn.setCustomValidity(
            due && !isDate(due)
                ? "enter a due date as YYYY-MM-DD"
                : due && isDate(issued) && due < issued
                  ? "due date can't be before the issue date"
                  : "",
        );
        for (const name of ["clientName", "number"]) {
            const input = fields[name];
            input.setCustomValidity(input.value.trim() ? "" : "please fill in this field");
        }
        const address = fields.clientLines.value.split("\n").filter((s) => s.trim());
        fields.clientLines.setCustomValidity(
            address.length > limits.clientLines ||
                address.some((s) => s.trim().length > limits.clientLine)
                ? `use up to ${limits.clientLines} lines with ${limits.clientLine} characters each`
                : "",
        );
        document.getElementById("changes").textContent =
            JSON.stringify(values()) === original ? "" : "unsaved changes";
        const interval = due ? String(daysBetween(issued, due)) : "";
        form.querySelectorAll("[data-days]").forEach((button) =>
            button.setAttribute("aria-pressed", String(button.dataset.days === interval)),
        );
    }

    function append(item) {
        const row = template.content.firstElementChild.cloneNode(true);
        if (item) {
            field(row, "title").value = item.title;
            field(row, "desc").value = item.desc;
            field(row, "qty").value = item.qtyHundredths / 100;
            field(row, "rate").value = (item.rateCents / 100).toFixed(2);
        }
        items.append(row);
        return row;
    }

    add.onclick = () => {
        if (add.disabled) return;
        const row = append();
        changed();
        update();
        field(row, "title").focus();
    };
    items.onclick = (event) => {
        const button = event.target.closest("[data-remove], [data-clone]");
        if (!button || button.disabled) return;
        const row = button.closest("[data-item]");
        let next = row.nextElementSibling ?? row.previousElementSibling;
        if (button.hasAttribute("data-clone")) {
            next = append();
            for (const key of ["title", "desc", "rate", "qty"])
                field(next, key).value = field(row, key).value;
            row.after(next);
        } else row.remove();
        changed();
        update();
        field(next, "title").focus();
    };
    let terms = daysBetween(fields.issuedOn.value, fields.dueOn.value);
    form.addEventListener("input", (event) => {
        changed();
        if (event.target === fields.dueOn) terms = null;
        if (event.target === fields.issuedOn && isDate(fields.issuedOn.value) && terms !== null)
            setTerms(terms);
        update();
    });
    form.addEventListener(
        "invalid",
        (event) => {
            const input = event.target;
            const details = input.closest("details");
            if (details) details.open = true;
            input.setAttribute("aria-invalid", "true");
        },
        true,
    );
    form.addEventListener("input", (event) => event.target.removeAttribute("aria-invalid"));

    const recent = document.getElementById("recent");
    if (recent)
        recent.onchange = () => {
            const option = recent.selectedOptions[0];
            if (!option.value) return;
            fields.clientName.value = option.value;
            fields.clientSub.value = option.dataset.sub;
            fields.clientLines.value = option.dataset.lines;
            document.getElementById("contact").open = !!(
                option.dataset.sub || option.dataset.lines
            );
            recent.selectedIndex = 0;
            changed();
            update();
        };
    function setTerms(days) {
        terms = days;
        fields.dueOn.value =
            days === null || !isDate(fields.issuedOn.value)
                ? ""
                : addDaysIso(fields.issuedOn.value, days);
    }
    form.querySelectorAll("[data-days]").forEach(
        (button) =>
            (button.onclick = () => {
                if (!fields.issuedOn.reportValidity()) return;
                setTerms(button.dataset.days === "" ? null : Number(button.dataset.days));
                changed();
                update();
            }),
    );

    document
        .querySelectorAll("[data-close]")
        .forEach((button) => (button.onclick = () => button.closest("dialog").close()));
    document.getElementById("preview").onclick = async (event) => {
        if (!form.reportValidity()) return;
        const button = event.currentTarget;
        button.disabled = true;
        try {
            const { html } = await request("preview", "POST", values());
            preview.querySelector(".doc").innerHTML = html;
            preview.showModal();
            preview.scrollTop = 0;
        } catch (error) {
            say(error.message);
        } finally {
            button.disabled = false;
        }
    };
    form.onsubmit = (event) => {
        event.preventDefault();
        save(values());
    };
    setupTemplates(form, request, values, ({ body, termsDays }) => {
        items.replaceChildren();
        body.items.forEach(append);
        fields.discount.value = body.discountCents / 100 || "";
        fields.discountLabel.value = body.discountLabel;
        fields.taxRate.value = body.taxBp / 100 || "";
        fields.note.value = body.note;
        extras.open = !!(body.discountCents || body.taxBp || body.discountLabel);
        setTerms(termsDays);
        changed();
        update();
    });
    document.getElementById("sheet").disabled = false;
    document.getElementById("editor-loading").remove();
    update();
    return () => JSON.stringify(values()) !== original;
}
