const { test, expect, PASSWORD, click, importKey, setPassword } = require("./wallet.cjs");

async function openWallet(page, desktop) {
  await desktop.open();
  await importKey(page);
}

test("keyboard and sleep lock a wallet even with a sheet open", async ({ page, desktop }) => {
  await openWallet(page, desktop);
  const unlock = page.getByLabel("Password", { exact: true });
  await page.getByLabel("Actions for XIAN").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Control+l");
  await expect(unlock).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await unlock.fill(PASSWORD);
  await unlock.press("Enter");
  await expect(page.getByText("Settings", { exact: true })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("xian-lock")));
  await expect(unlock).toBeVisible();
});

test("asset menu supports keyboard dismissal, hiding and restoring", async ({ page, desktop }) => {
  await openWallet(page, desktop);
  const menu = page.getByLabel("Actions for XIAN");
  const dialog = page.getByRole("dialog");
  await menu.focus();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Tab");
  await expect.poll(() => dialog.evaluate(element => element.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(menu).toBeFocused();
  await menu.click();
  await click(page, "Hide XIAN");
  await expect(page.getByText("No assets here")).toBeVisible();
  await click(page, "Manage");
  await expect(page.getByLabel("Move XIAN up")).toBeDisabled();
  await expect(page.getByLabel("Move XIAN down")).toBeDisabled();
  await page.getByLabel("Show XIAN").click();
  await page.getByRole("link", { name: /back/i }).first().click();
  await expect(menu).toBeVisible();
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
});

test("sleep hides a new recovery phrase before the first normal unlock", async ({ page, desktop }) => {
  await desktop.open();
  await click(page, "Create wallet");
  await setPassword(page);
  await click(page, "Create wallet");
  await click(page, "Show the words");
  await expect(page.getByText("Copy", { exact: true })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("xian-lock")));
  await expect(page.getByText("Enter your password to unlock.")).toBeVisible();
  await expect(page.getByText("Copy", { exact: true })).toHaveCount(0);
});

test("reorder assets with the keyboard and preserve the order after returning home", async ({ page, desktop }) => {
  await openWallet(page, desktop);
  // Supply an extra token offline, then reload the saved list with the refresh control.
  const key = "xian_wallet_state";
  const state = JSON.parse(desktop.vault.get(key));
  state.watchedAssets.push({ contract: "con_rose", symbol: "RSE", name: "Rose" });
  desktop.vault.set(key, JSON.stringify(state));
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByLabel("Actions for RSE")).toBeVisible();
  await click(page, "Manage");
  await page.getByLabel("Move RSE up").press("Enter");
  await expect(page.getByLabel("Move RSE up")).toBeDisabled();
  await page.getByRole("link", { name: /back/i }).first().click();
  const menus = page.getByRole("button", { name: /^Actions for / });
  await expect(menus.first()).toHaveAccessibleName("Actions for RSE");
  await expect(menus.last()).toHaveAccessibleName("Actions for XIAN");
  await menus.first().click();
  await click(page, "Send RSE");
  await expect(page.getByRole("heading", { name: "Send", exact: true })).toBeVisible();
});

test("desktop activity extends the default five-minute auto-lock timer", async ({ page, desktop }) => {
  await page.clock.install();
  await openWallet(page, desktop);
  await page.clock.fastForward("04:00");
  await page.getByLabel("Actions for XIAN").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.clock.fastForward("02:00");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.clock.fastForward("03:01");
  await expect(page.getByText("Enter your password to unlock.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("network warnings fit at the smallest desktop window size", async ({ page, desktop }) => {
  await page.setViewportSize({ width: 360, height: 480 });
  await openWallet(page, desktop);
  for (const text of ["The network cannot be reached", "Balances may be missing or out of date."]) {
    const message = page.getByText(text, { exact: true });
    await expect(message).toBeVisible();
    const clipped = await message.evaluate(node => node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1);
    expect(clipped).toBe(false);
  }
});
