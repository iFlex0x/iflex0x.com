(() => {
    const root = document.documentElement;
    const button = document.getElementById("Z_Theme");
    const color = document.querySelector('meta[name="theme-color"]');
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let running;
    function apply(light) {
        root.classList.toggle("light", light);
        button?.setAttribute("aria-pressed", String(light));
        color?.setAttribute("content", getComputedStyle(root).getPropertyValue("--bg").trim());
    }
    apply(root.classList.contains("light"));
    window.addEventListener("storage", (event) => {
        if (event.key === "Z_Theme") apply(event.newValue === "light");
    });
    window.addEventListener("pageshow", (event) => {
        if (event.persisted) {
            try {
                apply(localStorage.getItem("Z_Theme") === "light");
            } catch {}
        }
    });
    button?.addEventListener("click", () => {
        const light = !root.classList.contains("light");
        const change = () => {
            apply(light);
            try {
                localStorage.setItem("Z_Theme", light ? "light" : "dark");
            } catch {}
        };
        if (reduced.matches || !document.startViewTransition) return change();
        running?.skipTransition();
        const box = button.getBoundingClientRect();
        const x = box.left + box.width / 2;
        const y = box.top + box.height / 2;
        const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
        root.classList.add("switching");
        const transition = document.startViewTransition(change);
        running = transition;
        transition.ready
            .then(() => {
                root.animate(
                    [0, radius].map((r) => ({ clipPath: `circle(${r}px at ${x}px ${y}px)` })),
                    {
                        duration: 580,
                        easing: "cubic-bezier(.2,.75,.25,1)",
                        pseudoElement: "::view-transition-new(root)",
                    },
                );
            })
            .catch(() => {
                /* Superseded by another transition. */
            });
        transition.finished.finally(() => {
            if (running === transition) {
                running = undefined;
                root.classList.remove("switching");
            }
        });
    });

    const clock = document.querySelector("[data-clock]");
    if (clock) {
        const tick = () => {
            if (!document.hidden) clock.textContent = new Date().toISOString().slice(11, 19);
        };
        tick();
        setInterval(tick, 1000);
        document.addEventListener("visibilitychange", tick);
    }
})();
