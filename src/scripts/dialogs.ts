function installClipboard() {
    const copy = document.querySelector<HTMLButtonElement>("#copy")!;
    const address = document.querySelector<HTMLAnchorElement>(".email a")!;
    const feedback = document.querySelector("output")!;
    copy.onclick = async () => {
        try {
            await navigator.clipboard.writeText(address.textContent!.trim());
            feedback.textContent = "email copied";
        } catch {
            const range = document.createRange();
            range.selectNodeContents(address);
            const selection = getSelection();
            selection?.removeAllRanges();
            selection?.addRange(range);
            feedback.textContent = "address selected. copy it from here";
        }
    };
    copy.closest("dialog")!.addEventListener("close", () => {
        feedback.textContent = "";
    });
}

function connect(trigger: HTMLElement) {
    const modal = document.getElementById(trigger.dataset.panel!) as HTMLDialogElement;
    const detail = modal.querySelector<HTMLElement>(".detail")!;
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.setAttribute("aria-controls", modal.id);
    trigger.addEventListener("click", (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        modal.showModal();
        detail.scrollTop = 0;
    });
    modal.querySelector("button.close")!.addEventListener("click", () => modal.close());
    modal.addEventListener("click", (event) => {
        if (event.target === modal) modal.close();
    });
}

installClipboard();
document.querySelectorAll<HTMLElement>("[data-panel]").forEach(connect);
