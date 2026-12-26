export function confirmChange(label, message) {
    const dialog = document.querySelector("#confirmation");
    if (dialog.open) return Promise.resolve(false);
    dialog.returnValue = "";
    dialog.querySelector("h2").textContent = label + "?";
    dialog.querySelector("p").textContent = message;
    dialog.querySelector('[value="accept"]').textContent = label;
    return new Promise((resolve) => {
        dialog.addEventListener("close", () => resolve(dialog.returnValue === "accept"), {
            once: true,
        });
        dialog.showModal();
    });
}
