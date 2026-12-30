const { test, expect, importKey, click } = require("./wallet.cjs");

test("keyboard focus follows the tab, rounded row and whole password field", async ({ desktop, page }) => {
  await page.setViewportSize({ width: 360, height: 481 });
  await desktop.open();
  await importKey(page);
  await page.keyboard.press("Tab");
  const manage = page.getByRole("button", { name: "Manage", exact: true });
  await manage.focus();
  expect(await manage.evaluate(el => parseFloat(getComputedStyle(el).outlineOffset))).toBeGreaterThan(0);
  const settings = page.getByRole("tab", { name: "Settings" });
  await settings.focus();
  await expect(settings).toBeFocused();
  await expect(settings).toHaveCSS("outline-style", "none");
  const indicator = await settings.evaluate(el => getComputedStyle(el, "::before").height);
  expect(parseFloat(indicator)).toBeGreaterThan(0);
  await page.keyboard.press("Enter");
  await click(page, "Appearance");
  const dark = page.getByRole("button", { name: "Dark" });
  await dark.click();
  await expect(dark).not.toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Tab");
  await dark.focus();
  await expect(dark).toHaveCSS("outline-style", "solid");
  await expect(dark).not.toHaveCSS("border-radius", "0px");
  await page.keyboard.press("Control+l");
  const password = page.getByLabel("Password", { exact: true });
  await password.focus();
  const field = password.locator("..");
  await expect(password).toHaveCSS("outline-style", "none");
  const ink = await password.evaluate(el => getComputedStyle(el).color);
  await expect(field).toHaveCSS("border-color", ink);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Show password" })).toBeFocused();
  await expect(field).not.toHaveCSS("border-color", ink);
});

function scrollArea(element) {
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (["auto", "scroll"].includes(getComputedStyle(node).overflowY)) {
      return { position: node.scrollTop, range: node.scrollHeight - node.clientHeight };
    }
  }
  return { position: 0, range: 0 };
}

test("long settings scroll, the decorative lock screen watermark does not", async ({ desktop, page }) => {
  await page.setViewportSize({ width: 360, height: 481 });
  await desktop.open();
  await importKey(page);
  await click(page, "Settings");
  const accounts = page.getByText("Accounts", { exact: true }).last();
  await expect(accounts).toBeInViewport();
  await page.mouse.move(160, 220);
  await page.mouse.wheel(0, 360);
  await expect.poll(async () => (await accounts.evaluate(scrollArea)).position).toBeGreaterThan(0);
  await page.keyboard.press("Control+l");
  const hint = page.getByText("Enter your password to unlock.");
  await expect(hint).toBeInViewport();
  expect((await hint.evaluate(scrollArea)).range).toBe(0);
});
