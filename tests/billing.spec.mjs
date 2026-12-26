import { test, expect } from "@playwright/test";
test("ledger filters, line items, preview, sharing and payment stay consistent", async ({
    page,
}, info) => {
    const name = "Studio " + info.project.name;
    const number = "UI-" + info.project.name;
    const fits = async () =>
        expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        ).toBeTruthy();
    await page.goto("/admin");
    await page.locator('[data-filter="overdue"]').click();
    await expect(page.locator(".ledger")).toContainText("Radio North");
    await expect(page.locator(".ledger")).not.toContainText("Daybreak Studio");
    await page.locator("#reset-filters").click();
    await fits();
    await page.locator('a[href="/admin/new"]').click();
    await page.fill("#client", name);
    await page.fill("[name=number]", number);
    await page.fill("[name=title]", "Poster");
    await page.fill("[name=rate]", "100");
    await page.click("[data-clone]");
    await page.locator("[name=qty]").last().fill("1.5");
    await expect(page.locator("#total")).toHaveText("$250.00");
    await expect(page.locator("#changes")).toContainText("unsaved");
    await fits();
    await page.click("#preview");
    await expect(page.locator("#preview-dialog")).toContainText("$250.00");
    await expect(page.locator("#preview-dialog a.paybtn")).toHaveCount(0);
    await page.locator("#preview-dialog [data-close]").click();
    await page.click("#invoice-form [type=submit]");
    await expect(page.locator("#msg")).toHaveText("invoice saved");
    await fits();
    const url = await page.inputValue("#invoice-link");
    expect(new URL(url).origin).toBe(new URL(page.url()).origin);
    await page.click('[data-action="paid"]');
    await page.keyboard.press("Escape");
    await expect(page.locator("#confirmation")).not.toHaveAttribute("open", "");
    await page.click('[data-action="paid"]');
    await page.locator('#confirmation [value="accept"]').click();
    await expect(page.locator(".doc")).toContainText("total paid");
    await page.goto(url);
    await expect(page.locator(".doc")).toContainText("payment receipt");
    await expect(page.locator(".doc")).toContainText(name);
    await expect(page.locator(".doc")).toContainText("$250.00");
    await expect(page.locator(".paybtn,.qr")).toHaveCount(0);
    await fits();
    await page.goto("/admin");
    await page.fill("#find-invoice", number);
    await expect(page.locator(".ledger .list-row")).toHaveCount(1);
    await expect(page.locator(".ledger")).toContainText(name);
});

test("profile and billing share the same theme, controls and invoice widgets", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/api/listening", (r) => r.fulfill({ json: {} }));
    await page.route("**/api/plane", (r) => r.fulfill({ json: {} }));
    await page.goto("/");
    const toggle = page.getByRole("button", { name: "Light mode" });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await page.goto("/admin");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await toggle.click();
    await expect(page.locator("html")).not.toHaveClass(/switching/);
    await page.locator(".list-row:has-text('Daybreak Studio') .list-main").click();
    const shared = await page.inputValue("#invoice-link");
    await page.click("#preview");
    const labels = ["from", "bill to", "items", "totals", "payment", "notes"];
    await expect(page.locator("#preview-dialog")).toBeVisible();
    await expect(page.locator("#preview-dialog .card .head h2")).toHaveText(labels);
    await page.goto(shared);
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator(".card .head h2")).toHaveText(labels);
    await expect(page.locator(".card .chip svg")).toHaveCount(6);
});

test("client picker, disclosures and template confirmation retain native form behaviour", async ({
    page,
}, info) => {
    await page.goto("/admin/new");
    const picker = page.locator("#recent");
    await picker.click();
    await expect(picker).toHaveCSS("appearance", "base-select");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(page.locator("#client")).not.toHaveValue("");
    await expect(picker).toHaveValue("");
    await page.fill("[name=title]", "Poster");
    await page.fill("[name=rate]", "145");
    await page.click("#extras summary");
    await page.fill("[name=discount]", "15");
    await page.click("#save-template");
    const name = "Posters " + info.project.name;
    await page.fill("#template-form input", name);
    await page.click("#template-form [type=submit]");
    await expect(page.locator("#edit-template")).toBeVisible();
    await page.click("#edit-template");
    await page.click("#delete-template");
    await page.keyboard.press("Escape");
    await expect(page.locator("#template-dialog")).toBeVisible();
    await page.click("#delete-template");
    await page.click('#confirmation [value="accept"]');
    await expect(page.locator("#template-status")).toHaveText("template deleted");
    await expect(page.locator("#total")).toHaveText("$130.00");
});
