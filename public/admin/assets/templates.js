import { confirmChange } from "./confirm.js";
import { daysBetween } from "./dates.js";

export function setupTemplates(form, request, values, apply) {
    const picker = document.getElementById("templates");
    const status = document.getElementById("template-status");
    const edit = document.getElementById("edit-template");
    const dialog = document.getElementById("template-dialog");
    const editor = document.getElementById("template-form");
    const remove = document.getElementById("delete-template");
    const message = editor.querySelector('[role="alert"]');
    const fields = form.elements;
    let templates = [];
    let current = "";
    let editId = "";

    async function refresh() {
        try {
            templates = await request("templates");
            picker.replaceChildren(new Option("apply template", ""));
            for (const t of templates) picker.add(new Option(t.name, t.id));
            picker.value = current;
            picker.disabled = !templates.length;
            edit.hidden = !current;
        } catch {
            status.textContent = "templates unavailable";
        }
    }
    picker.onchange = async () => {
        const selected = templates.find((t) => t.id === picker.value);
        if (!selected) {
            current = "";
            edit.hidden = true;
            return;
        }
        const data = values();
        if (
            (data.items.length > 1 ||
                data.items.some((i) => i.title || i.desc || i.rate || i.qty !== "1") ||
                data.dueOn ||
                data.discountLabel ||
                data.note ||
                data.discount ||
                data.taxRate) &&
            !(await confirmChange(
                "apply template",
                "This replaces the work, terms and notes. Your client and invoice number stay the same.",
            ))
        ) {
            picker.value = current;
            return;
        }
        current = selected.id;
        apply(selected);
        edit.hidden = false;
        status.textContent = "template applied";
    };
    function open(template) {
        editId = template?.id ?? "";
        remove.hidden = !template;
        editor.elements.namedItem("name").value = template?.name ?? "";
        document.getElementById("template-heading").textContent = template
            ? `replace “${template.name}” with this invoice's work?`
            : "save template";
        editor.querySelector('[type="submit"]').textContent = template
            ? "replace template"
            : "save template";
        message.textContent = "";
        dialog.showModal();
    }
    document.getElementById("save-template").onclick = () => open();
    edit.onclick = () => open(templates.find((t) => t.id === current));
    async function store(method) {
        const deleting = method === "DELETE";
        const { items, discount, discountLabel, taxRate, note } = values();
        if (!deleting && (!fields.issuedOn.validity.valid || !fields.dueOn.validity.valid)) {
            message.textContent = "check the issue and due dates before saving terms";
            return;
        }
        const termsDays = daysBetween(fields.issuedOn.value, fields.dueOn.value);
        const data = deleting
            ? { id: editId }
            : {
                  id: editId,
                  name: editor.elements.namedItem("name").value,
                  items,
                  discount,
                  discountLabel,
                  taxRate,
                  note,
                  termsDays,
              };
        editor.querySelectorAll("button").forEach((b) => (b.disabled = true));
        try {
            const result = await request("templates", method, data);
            current = deleting ? "" : result.id;
            dialog.close();
            status.textContent = deleting ? "template deleted" : "template saved";
            await refresh();
        } catch (error) {
            message.textContent = error.message;
        } finally {
            editor.querySelectorAll("button").forEach((b) => (b.disabled = false));
        }
    }
    remove.onclick = async () => {
        if (await confirmChange("delete template", "Existing invoices will stay as they are."))
            store("DELETE");
    };
    editor.onsubmit = (event) => {
        event.preventDefault();
        store(editId ? "PUT" : "POST");
    };
    refresh();
}
