const stage = document.querySelector<HTMLElement>(".stage")!;
const pieces = [...stage.querySelectorAll<HTMLElement>(".piece")];
const thumbs = [...document.querySelectorAll<HTMLAnchorElement>(".thumbnails a")];
const counter = document.querySelector("#number")!;
const announcement = document.querySelector(".announce")!;
const viewer = document.querySelector("dialog")!;
const enlarged = viewer.querySelector("img")!;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
let current = 0;
document.querySelectorAll('header a[href="/"]').forEach((link) => {
    link.addEventListener("click", (event) => {
        if (!(event instanceof MouseEvent) || modified(event)) return;
        try {
            sessionStorage.setItem("from-work", String(Date.now()));
        } catch {}
    });
});

function show(index: number) {
    const next = (index + pieces.length) % pieces.length;
    if (next === current) return;
    const hadFocus = pieces[current].contains(document.activeElement);
    pieces[current].inert = true;
    thumbs[current].removeAttribute("aria-current");
    current = next;
    pieces[current].inert = false;
    thumbs[current].setAttribute("aria-current", "true");
    counter.textContent = String(current + 1).padStart(2, "0");
    const title = pieces[current].querySelector("h2")!.textContent;
    announcement.textContent = `${title}, ${current + 1} of ${pieces.length}`;
    if (hadFocus) pieces[current].querySelector("a")!.focus({ preventScroll: true });
}

function modified(event: MouseEvent | KeyboardEvent) {
    return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
}

thumbs.forEach((thumb, index) => {
    thumb.addEventListener("click", (event) => {
        if (modified(event)) return;
        event.preventDefault();
        show(index);
    });
});
document.querySelector("#prev")!.addEventListener("click", () => show(current - 1));
document.querySelector("#next")!.addEventListener("click", () => show(current + 1));
document.addEventListener("keydown", (event) => {
    if (viewer.open || modified(event)) return;
    if (event.key === "ArrowLeft") show(current - 1);
    if (event.key === "ArrowRight") show(current + 1);
});

let start: Touch | null = null;
stage.addEventListener(
    "touchstart",
    (event) => {
        start = event.touches.length === 1 ? event.touches[0] : null;
    },
    { passive: true },
);
stage.addEventListener(
    "touchend",
    (event) => {
        if (!start) return;
        const dx = event.changedTouches[0].clientX - start.clientX;
        const dy = event.changedTouches[0].clientY - start.clientY;
        if (Math.abs(dx) > Math.max(45, Math.abs(dy) * 1.5)) show(current + (dx < 0 ? 1 : -1));
        start = null;
    },
    { passive: true },
);

// Animate between the two rendered rectangles, even after a resize or rotation.
function zoom(direction: "normal" | "reverse") {
    if (reducedMotion.matches) return;
    const from = pieces[current].querySelector(".art")!.getBoundingClientRect();
    const to = enlarged.getBoundingClientRect();
    if (!to.width) return;
    const x = from.left - to.left;
    const y = from.top - to.top;
    return enlarged.animate(
        [
            {
                transformOrigin: "0 0",
                transform: `translate(${x}px,${y}px) scale(${from.width / to.width})`,
            },
            { transformOrigin: "0 0", transform: "none" },
        ],
        {
            duration: direction === "normal" ? 460 : 320,
            direction,
            easing:
                direction === "normal" ? "cubic-bezier(.2,.8,.18,1)" : "cubic-bezier(.82,0,.8,.2)",
        },
    );
}

pieces.forEach((piece) => {
    const link = piece.querySelector<HTMLAnchorElement>(".art")!;
    const image = link.querySelector("img")!;
    link.addEventListener("click", (event) => {
        if (modified(event) || !viewer.showModal) return;
        event.preventDefault();
        enlarged.src = image.src;
        enlarged.alt = image.alt;
        viewer.showModal();
        zoom("normal");
    });
});
function closeViewer() {
    if (viewer.classList.contains("closing")) return;
    viewer.classList.add("closing");
    const finish = () => {
        viewer.close();
        viewer.classList.remove("closing");
    };
    // Dismiss immediately if the user interrupts the initial zoom.
    const running = enlarged.getAnimations();
    if (running.length) {
        running.forEach((animation) => animation.cancel());
        return finish();
    }
    const animation = zoom("reverse");
    if (!animation) return finish();
    animation.onfinish = finish;
}
viewer.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeViewer();
});
viewer.addEventListener("click", closeViewer);
