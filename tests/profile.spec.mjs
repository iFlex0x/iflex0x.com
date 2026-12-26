import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
    await page.route("**/api/*", (route) => route.fulfill({ json: {} }));
});

test("profile overlays close and return focus without jumping", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#listening")).toContainText("no recent track");
    for (const name of ["aviation", "setup", "contact"]) {
        const button = page.locator(`[data-panel="${name}"]`);
        await button.scrollIntoViewIfNeeded();
        await button.focus();
        const scrollY = await page.evaluate(() => window.scrollY);
        await button.press("Enter");
        const dialog = page.getByRole("dialog");
        await expect(dialog).toBeVisible();
        await expect(dialog).toHaveAttribute("id", name);
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        await expect(button).toBeFocused();
        expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
    }
});

test("short displays retain the close control after scrolling", async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto("/");
    await page.getByRole("button", { name: "my setup" }).click();
    await page.locator("#setup .detail").evaluate((el) => (el.scrollTop = el.scrollHeight));
    const close = page.getByRole("button", { name: "Close", exact: true });
    await expect(close).toBeInViewport();
    await close.click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("theme survives gallery navigation and the viewer supports the keyboard", async ({ page }) => {
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto("/");
    const light = page.getByRole("button", { name: "Light mode" });
    await light.click();
    await expect(light).toHaveAttribute("aria-pressed", "true");
    await page.locator(".work-link").click();
    await expect(page).toHaveURL(/\/work\/?$/);
    await page.keyboard.press("ArrowLeft");
    const art = page.getByLabel("Enlarge Hour 47");
    await art.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(art).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByLabel("Show Sophia")).toHaveAttribute("aria-current", "true");
    await page.getByText("Back home").click();
    await expect(page.locator(".intro")).toHaveCSS("animation-name", "none");
    expect(pageErrors).toEqual([]);
    await expect(light).toHaveAttribute("aria-pressed", "true");
});

test("feeds handle live data and invalid images", async ({ page }) => {
    await page.route("https://example.org/cover", (route) => route.abort());
    await page.route("**/api/listening", (route) =>
        route.fulfill({
            json: {
                id: "example",
                song: "Song",
                artist: "Artist",
                live: true,
                art: "https://example.org/cover",
            },
        }),
    );
    await page.route("https://example.org/aircraft", (route) =>
        route.fulfill({ path: "public/logo.png" }),
    );
    await page.route("**/api/plane", (route) =>
        route.fulfill({
            json: {
                reg: "9V-SKA",
                src: "https://example.org/aircraft",
                link: "https://example.org/photo",
                by: "Photo credit",
            },
        }),
    );
    await page.goto("/");
    const track = page.locator("#listening");
    await expect(track).toHaveAttribute("href", "https://open.spotify.com/track/example");
    await expect(track.locator("img")).toBeHidden();
    await expect(track.locator("small")).toHaveText("listening now");
    await expect(page.locator(".aviation img")).toHaveAttribute(
        "src",
        "https://example.org/aircraft",
    );
    await expect(page.locator("#plane-label")).toBeVisible();
    await page.getByRole("button", { name: "aviation" }).click();
    await expect(page.locator("#aviation img")).toHaveAttribute(
        "src",
        "https://example.org/aircraft",
    );
    await expect(page.locator("#aviation-title")).toHaveText("Airbus A380-800");
    await expect(page.locator("#aviation img")).toHaveAttribute("alt", "Airbus A380-800 · 9V-SKA");
    await expect(page.locator("#credit")).toContainText("9V-SKA · Photo credit");
});

test("the poster reveal finishes and is stationary with reduced motion", async ({ page }) => {
    await page.goto("/");
    const title = page.locator(".invitation");
    await page.evaluate(() => scrollTo({ top: document.body.scrollHeight, behavior: "instant" }));
    await expect(title).toHaveCSS("opacity", "1");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(page.locator(".posters")).toHaveCSS("mask-image", "none");
    await expect(title).toHaveCSS("animation-name", "none");
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBeTruthy();
});

test("music can recover from an outage without a reload or cover art", async ({ page }) => {
    let attempts = 0;
    await page.route("**/api/listening", (route) =>
        attempts++ === 0
            ? route.abort()
            : route.fulfill({
                  json: {
                      song: "Track",
                      artist: "Artist",
                      id: "ID123",
                      t: Date.now() - 7200000,
                      live: false,
                  },
              }),
    );
    await page.goto("/");
    const card = page.locator("#listening");
    await expect(card).toContainText("feed unavailable");
    await page.getByRole("button", { name: "retry" }).click();
    await expect(card).toContainText("played 2h ago");
    await expect(card).toHaveAttribute("href", "https://open.spotify.com/track/ID123");
    await expect(card.locator("img")).toBeHidden();
});

test("hearts track the hand positions and the key uses the detailed SVG", async ({ page }) => {
    await page.goto("/");
    const centres = await page.evaluate(() => {
        const portrait = document.querySelector(".hugo").getBoundingClientRect();
        return [...document.querySelectorAll(".palm")].map((el) => {
            const box = el.getBoundingClientRect();
            return [
                Math.round(((box.x + box.width / 2 - portrait.x) * 488) / portrait.width),
                Math.round(((box.y + box.height / 2 - portrait.y) * 639) / portrait.height),
            ];
        });
    });
    expect(centres).toEqual([
        [110, 300],
        [378, 300],
    ]);
    await expect(page.locator(".setup img")).toHaveAttribute("src", "/logo.svg");
    await expect(page.locator(".brand img")).toHaveAttribute("src", "/logo.svg");
});

test("open music cards react to song, pause, resume and stop without reloading", async ({
    page,
}) => {
    const base = Date.parse("2026-12-26T12:00:00Z");
    const playedAt = base - 120_000;
    const responses = [
        {
            id: "A",
            song: "Song A",
            artist: "Artist A",
            art: "https://example.org/a.png",
            t: playedAt,
            live: true,
        },
        {
            id: "B",
            song: "Song B",
            artist: "Artist B",
            art: "https://example.org/b.png",
            t: playedAt,
            live: true,
        },
        {
            id: "B",
            song: "Song B",
            artist: "Artist B",
            art: "https://example.org/b.png",
            t: playedAt,
            live: false,
        },
        {
            id: "B",
            song: "Song B",
            artist: "Artist B",
            art: "https://example.org/b.png",
            t: playedAt,
            live: true,
        },
        {
            id: "B",
            song: "Song B",
            artist: "Artist B",
            art: "https://example.org/b.png",
            t: playedAt,
            live: false,
        },
    ];
    let stage = 0;
    let calls = 0;
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.clock.install({ time: new Date(base) });
    await page.route("https://example.org/**", (route) =>
        route.fulfill({ path: "public/logo.png" }),
    );
    await page.route("**/api/plane", (route) => route.fulfill({ json: {} }));
    await page.route("**/api/listening", (route) => {
        calls++;
        return route.fulfill({ json: responses[stage] });
    });
    await page.goto("/");
    const card = page.locator("#listening");
    const cover = card.locator("img");
    await expect(card.locator("strong")).toHaveText("Song A");
    await expect(card).toHaveAttribute("data-live", "true");
    await expect(card.locator("small")).toHaveText("listening now");
    await expect(card).toHaveAttribute("href", "https://open.spotify.com/track/A");
    await expect(cover).toHaveAttribute("src", "https://example.org/a.png");
    await expect(cover).toBeVisible();
    expect(calls).toBe(1);
    expect(pageErrors).toEqual([]);

    stage = 1;
    await page.clock.runFor(5000);
    await expect(card.locator("strong")).toHaveText("Song B");
    await expect(card.locator(".track span")).toHaveText("Artist B");
    await expect(card).toHaveAttribute("data-live", "true");
    await expect(card).toHaveAttribute("href", "https://open.spotify.com/track/B");
    await expect(card).toHaveAttribute("title", "Song B · Artist B");
    await expect(card).toHaveAttribute(
        "aria-label",
        "Song B by Artist B, listening now on Spotify",
    );
    await expect(cover).toHaveAttribute("src", "https://example.org/b.png");
    await expect(cover).toBeVisible();

    stage = 2;
    await page.clock.runFor(5000);
    await expect(card.locator("small")).toHaveText("played 2m ago");
    await expect(card).toHaveAttribute("data-live", "false");
    await expect(card).toHaveAttribute("aria-label", "Song B by Artist B on Spotify");
    await expect(card.locator("strong")).toHaveText("Song B");
    await expect(cover).toBeVisible();
    await expect(page.getByRole("link", { name: "Song B by Artist B on Spotify" })).toBeVisible();

    stage = 3;
    await page.clock.runFor(5000);
    await expect(card).toHaveAttribute("data-live", "true");
    await expect(card.locator("small")).toHaveText("listening now");
    await expect(card).toHaveAttribute("href", "https://open.spotify.com/track/B");

    stage = 4;
    await page.clock.runFor(5000);
    await expect(card).toHaveAttribute("data-live", "false");
    await expect(card.locator("small")).toHaveText("played 2m ago");
    await expect(card.locator("strong")).toHaveText("Song B");
    expect(pageErrors).toEqual([]);
});

test("hidden music cards stop polling and resync on visibility, online and pageshow", async ({
    page,
}) => {
    const base = Date.parse("2026-12-26T12:00:00Z");
    await page.addInitScript(() => {
        window.__hidden = false;
        Object.defineProperty(document, "hidden", {
            configurable: true,
            get: () => window.__hidden,
        });
    });
    await page.clock.install({ time: new Date(base) });
    await page.route("https://example.org/**", (route) =>
        route.fulfill({ path: "public/logo.png" }),
    );
    await page.route("**/api/plane", (route) => route.fulfill({ json: {} }));
    let calls = 0;
    await page.route("**/api/listening", (route) => {
        calls++;
        return route.fulfill({
            json: {
                id: "A",
                song: "Song A",
                artist: "Artist A",
                art: "https://example.org/a.png",
                t: base - 60000,
                live: true,
            },
        });
    });
    await page.goto("/");
    const card = page.locator("#listening");
    await expect(card).toHaveAttribute("data-live", "true");
    await expect.poll(() => calls).toBe(1);

    await page.clock.runFor(5000);
    await expect.poll(() => calls).toBe(2);

    await page.evaluate(() => {
        window.__hidden = true;
        document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.clock.runFor(25000);
    expect(calls).toBe(2);

    await page.evaluate(() => {
        window.__hidden = false;
        document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect.poll(() => calls).toBe(3);

    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect.poll(() => calls).toBe(4);

    await page.evaluate(() =>
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })),
    );
    await expect.poll(() => calls).toBe(5);

    await page.clock.runFor(5000);
    await expect.poll(() => calls).toBe(6);
    await page.clock.runFor(500);
    expect(calls).toBe(6);
});

test("a music outage keeps the last track and only expires live state", async ({ page }) => {
    const base = Date.parse("2026-12-26T12:00:00Z");
    const playedAt = base - 120_000;
    let online = true;
    let calls = 0;
    let payload = {
        id: "A",
        song: "Song A",
        artist: "Artist A",
        art: "https://example.org/a.png",
        t: playedAt,
        live: true,
    };
    await page.clock.install({ time: new Date(base) });
    await page.route("https://example.org/**", (route) =>
        route.fulfill({ path: "public/logo.png" }),
    );
    await page.route("**/api/plane", (route) => route.fulfill({ json: {} }));
    await page.route("**/api/listening", (route) => {
        calls++;
        if (!online) return route.abort();
        return route.fulfill({ json: payload });
    });
    await page.goto("/");
    const card = page.locator("#listening");
    await expect(card).toHaveAttribute("data-live", "true");
    await expect(card.locator("img")).toBeVisible();

    online = false;
    await page.clock.runFor(5000);
    await expect.poll(() => calls).toBe(2);
    await expect(card).toHaveAttribute("data-live", "true");
    await expect(card.locator("strong")).toHaveText("Song A");
    await expect(card).toHaveAttribute("href", "https://open.spotify.com/track/A");
    await expect(card.locator("img")).toBeVisible();

    await page.clock.runFor(35000);
    await expect.poll(() => calls).toBeGreaterThan(2);
    await expect(card).toHaveAttribute("data-live", "false");
    await expect(card.locator("strong")).toHaveText("Song A");
    await expect(card).toHaveAttribute("href", "https://open.spotify.com/track/A");
    await expect(card.locator("img")).toBeVisible();
    await expect(page.getByRole("button", { name: "retry" })).toBeVisible();

    online = true;
    payload = { ...payload, live: false };
    await page.getByRole("button", { name: "retry" }).click();
    await expect(card.locator("small")).toHaveText("played 2m ago");
    await expect(card).toHaveAttribute("data-live", "false");
    await expect(page.getByRole("button", { name: "retry" })).toBeHidden();
});

test("widgets keep the page still and only scroll when content really overflows", async ({
    page,
}) => {
    await page.setViewportSize({ width: 1340, height: 1000 });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    for (const name of ["aviation", "setup", "contact"]) {
        const shifts = await page.evaluate(async (id) => {
            const dialog = document.getElementById(id);
            const detail = dialog.querySelector(".detail");
            const left = () => document.querySelector(".shell").getBoundingClientRect().left;
            const before = left();
            document.querySelector('[data-panel="' + id + '"]').click();
            const frames = [];
            for (let i = 0; i < 22; i++) {
                await new Promise(requestAnimationFrame);
                frames.push([left() - before, detail.scrollHeight - detail.clientHeight]);
            }
            return frames;
        }, name);
        expect(shifts.every(([x, overflow]) => x === 0 && overflow === 0)).toBeTruthy();
        await page.keyboard.press("Escape");
        const opener = page.locator('[data-panel="' + name + '"]');
        await opener.press("Enter");
        await expect(page.locator("#" + name)).toHaveAttribute("open", "");
        await page.keyboard.press("Escape");
        await expect(opener).toBeFocused();
    }
});
