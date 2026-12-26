import { confirmChange } from "./confirm.js";
import { setupEditor } from "./editor.js";
import { setupList } from "./list.js";

const message = document.getElementById("msg");
const revision = document.getElementById("main").dataset.revision;
const form = document.getElementById("invoice-form");
const filters = document.getElementById("filters");
if (filters) setupList(filters);
const copyDialog = document.getElementById("copy-dialog");
copyDialog?.addEventListener("close", () => {
    copyDialog.querySelector("input").value = "";
});
let busy = false;
let hasEdits = () => false;

function say(text) {
    message.textContent = text;
    if (text && revision && text.includes("changed elsewhere")) {
        const latest = document.createElement("a");
        latest.href = location.pathname;
        latest.target = "_blank";
        latest.rel = "noopener noreferrer";
        latest.textContent = "open latest invoice";
        message.append(" ", latest);
    }
    if (text) message.scrollIntoView({ block: "nearest" });
}

async function request(path, method = "GET", data) {
    const response = await fetch(`/admin/api/${path}`, {
        method,
        headers: {
            "Content-Type": "application/json",
            "X-Admin-Request": "1",
            ...(revision && { "X-Invoice-Revision": revision }),
        },
        body: JSON.stringify(data),
    });
    if (
        response.redirected ||
        response.status === 403 ||
        !response.headers.get("content-type")?.includes("application/json")
    )
        throw new Error("couldn't verify your session. sign in in another tab, then retry.");
    const result = await response.json();
    if (result.error === "invoice changed, reload")
        throw new Error("this invoice changed elsewhere. your edits are still here.");
    if (!response.ok) throw new Error(result.error ?? "request failed");
    return result;
}

function lock(value) {
    busy = value;
    if (form) document.getElementById("sheet").disabled = value;
    document.querySelectorAll("[data-action]").forEach((button) => (button.disabled = value));
}

if (form) {
    const warnOnExit = (event) => {
        if (hasEdits()) event.preventDefault();
    };
    hasEdits = setupEditor(form, {
        request,
        say,
        save: async (data) => {
            if (busy) return;
            const id = form.dataset.id;
            lock(true);
            try {
                const saved = await request(
                    id ? `invoices/${id}` : "invoices",
                    id ? "PUT" : "POST",
                    data,
                );
                window.removeEventListener("beforeunload", warnOnExit);
                if (id) {
                    history.replaceState(null, "", "#saved");
                    location.reload();
                } else location.replace(`/admin/invoice/${saved.id}#saved`);
            } catch (error) {
                lock(false);
                if (error.message === "number already used") form.elements.number.focus();
                say(error.message);
            }
        },
    });
    window.addEventListener("beforeunload", warnOnExit);
}

const confirmations = {
    paid: "Only mark this paid after you receive the payment. Your client will see a receipt.",
    void: "Your client can still read the invoice until the link expires. Payment will be disabled.",
    open: "The client will be able to pay this invoice again.",
    revoke: "The current link will stop working for your client.",
    rotate: "The old link will stop working immediately. Share the replacement with your client.",
};

document.querySelectorAll("[data-action]").forEach((button) =>
    button.addEventListener("click", async () => {
        if (busy) return;
        if (hasEdits()) return say("save your changes first");
        const action = button.dataset.action;
        if (
            confirmations[action] &&
            !(await confirmChange(button.textContent, confirmations[action]))
        )
            return;
        lock(true);
        try {
            const id = document.getElementById("sharing").dataset.id;
            const result = await request(`invoices/${id}/action`, "POST", { action });
            if (result.url) {
                document.getElementById("invoice-link").value = result.url;
                try {
                    await navigator.clipboard.writeText(result.url);
                    history.replaceState(null, "", "#copied");
                } catch {
                    history.replaceState(null, "", "#new-link");
                }
            }
            location.reload();
        } catch (error) {
            lock(false);
            say(error.message);
        }
    }),
);

const notices = {
    "#saved": "invoice saved",
    "#copied": "new link copied",
    "#new-link": "link replaced. select the new link to copy it manually.",
};
if (notices[location.hash]) {
    say(notices[location.hash]);
    history.replaceState(null, "", location.pathname);
}

document.querySelectorAll("[data-copy]").forEach((button) =>
    button.addEventListener("click", async () => {
        if (busy) return;
        if (hasEdits()) return say("save your changes before sharing the invoice");
        const link = document.getElementById("invoice-link");
        button.disabled = true;
        const verified = request(`invoices/${button.dataset.copy}`).then((current) => {
            if (busy || (revision && current.revision !== revision))
                throw new Error(
                    "this invoice changed elsewhere. check the latest version before sharing.",
                );
            return current.url;
        });
        try {
            // Safari needs the clipboard operation to start inside the click gesture.
            if (navigator.clipboard?.write && window.ClipboardItem) {
                const text = verified.then((url) => new Blob([url], { type: "text/plain" }));
                await Promise.all([
                    text,
                    navigator.clipboard.write([new ClipboardItem({ "text/plain": text })]),
                ]);
            } else {
                const url = await verified;
                await navigator.clipboard.writeText(url);
            }
            button.textContent = "copied";
            setTimeout(() => (button.textContent = "copy link"), 1500);
        } catch {
            try {
                const url = await verified;
                if (copyDialog) {
                    const field = copyDialog.querySelector("input");
                    field.value = url;
                    copyDialog.showModal();
                    field.select();
                } else {
                    say("copy the selected link manually");
                    link.select();
                }
            } catch (requestError) {
                return say(requestError.message);
            }
        } finally {
            button.disabled = false;
        }
    }),
);

document
    .querySelectorAll("[data-action], [data-copy], .share-settings details")
    .forEach((control) => {
        control.hidden = false;
    });
