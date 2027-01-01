const { test, expect, PASSWORD, click, finishSetup, importKey, setPassword } = require("./wallet.cjs");

const PHRASE = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const input = (page, label) => page.getByLabel(label, { exact: true });
const wallet = desktop => JSON.parse(desktop.vault.get("xian_wallet_state"));
const prefs = desktop => JSON.parse(desktop.vault.get("xian_prefs"));

test("import a phrase, add and rename an account, switch back and remove the second account", async ({ desktop, page }) => {
  await desktop.open();
  await click(page, "I already have a wallet");
  await click(page, "Recovery phrase");
  await input(page, "Recovery phrase").fill("invalid");
  await setPassword(page);
  await click(page, "Import recovery phrase");
  await expect(page.getByText("This is not a recovery phrase.")).toBeVisible();
  await input(page, "Recovery phrase").fill(PHRASE);
  await click(page, "Import recovery phrase");
  await finishSetup(page);
  await click(page, "Settings");
  await click(page, "Accounts");
  await click(page, "Add account");
  await input(page, "Rename Account 2").click();
  await input(page, "Name").fill("Savings");
  await click(page, "Save");
  await expect(input(page, "Rename Savings")).toBeVisible();
  await click(page, "Account 1");
  await expect.poll(() => wallet(desktop).activeAccountIndex).toBe(0);
  await input(page, "Remove Savings").click();
  await click(page, "Remove");
  await expect.poll(() => wallet(desktop).accounts.length).toBe(1);
});

async function openSettings(desktop, page) {
  await desktop.open();
  await importKey(page);
  await click(page, "Settings");
}

// Some Linux WebKit builds ignore the SVG tint on the default back button.
async function backArrowIsVisibleInDarkMode(back) {
  const png = await back.screenshot({ style: "a * { filter: none !important }" });
  return back.evaluate(async (_, data) => {
    const image = new Image();
    image.src = "data:image/png;base64," + data;
    await image.decode();
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    // Sample green in the corner and look for the light arrow on the dark header.
    return pixels[1] < 80 && pixels.some((value, i) => i % 4 === 1 && value > 160);
  }, png.toString("base64"));
}

test("changing appearance, currency and lock interval persists across restart", async ({ desktop, page }) => {
  await openSettings(desktop, page);
  await click(page, "Appearance");
  await click(page, "Dark");
  await expect.poll(() => prefs(desktop).theme).toBe("dark");
  const back = page.getByRole("link", { name: /back/i }).first();
  expect(await backArrowIsVisibleInDarkMode(back)).toBe(true);
  await page.getByRole("switch", { name: "Actions at the bottom" }).click();
  await expect.poll(() => prefs(desktop).quickActionsPosition).toBe("bottom");
  await back.click();
  await click(page, "Currency");
  await click(page, "EUR");
  await expect.poll(() => prefs(desktop).fiatCurrency).toBe("EUR");
  await page.getByRole("link", { name: /back/i }).first().click();
  await click(page, "Auto-lock");
  await click(page, "After 1 minute");
  await expect.poll(() => prefs(desktop).autoLockMinutes).toBe(1);
  await page.reload();
  await input(page, "Password").fill(PASSWORD);
  await click(page, "Unlock");
  await click(page, "Settings");
  for (const value of ["Dark", "EUR", "After 1 minute"]) {
    await expect(page.getByText(value, { exact: true })).toBeVisible();
  }
});

test("cancel an unrecognized address, save and remove a valid contact", async ({ desktop, page }) => {
  await openSettings(desktop, page);
  await click(page, "Contacts");
  await input(page, "Name").fill("Ada");
  await input(page, "Address").fill("?");
  await click(page, "Save contact");
  await expect(page.getByText("Save this address?")).toBeVisible();
  await click(page, "Cancel");
  await expect(page.getByText("Save this address?")).toBeHidden();
  await input(page, "Address").fill("AB".repeat(32));
  await click(page, "Save contact");
  await expect(page.getByText("ab".repeat(32))).toBeVisible();
  await input(page, "Remove Ada").click();
  await click(page, "Remove");
  await expect(page.getByText("No contacts yet")).toBeVisible();
});

test("reject insecure remote RPC and save, switch and remove a local node", async ({ desktop, page }) => {
  await openSettings(desktop, page);
  await click(page, "Networks");
  const panel = page.getByText("Current network", { exact: true }).locator("..");
  await expect(panel.getByText("Chain ID", { exact: true })).toBeVisible();
  const values = panel.getByText(/^http:|^xian-local-1$/);
  await expect(values).toHaveCount(3);
  const left = await values.evaluateAll(items => items.map(item => {
    const text = document.createRange();
    text.selectNodeContents(item);
    return text.getBoundingClientRect().left;
  }));
  expect(new Set(left).size).toBe(1);
  await click(page, "Add network");
  await input(page, "Name").fill("Spare");
  await input(page, "RPC URL").fill("http://node.example");
  await click(page, "Save");
  await expect(page.getByText(/connection is not encrypted/)).toBeVisible();
  await input(page, "RPC URL").fill("http://127.0.0.1:37301");
  await click(page, "Save");
  await expect(page.getByText(/enter the expected chain ID/)).toBeVisible();
  await input(page, "Chain ID").fill("example-local");
  await click(page, "Save");
  await expect(page.getByText("example-local", { exact: true })).toBeVisible();
  await click(page, "Local node");
  await expect.poll(() => wallet(desktop).activeNetworkId).toBe("xian-local");
  await input(page, "Edit Spare").click();
  await click(page, "Delete network");
  await click(page, "Delete");
  await expect.poll(() => wallet(desktop).networkPresets.length).toBe(1);
});

test("require password for key export and confirm destructive wallet removal", async ({ desktop, page }) => {
  await openSettings(desktop, page);
  await click(page, "Private key");
  await input(page, "Password").fill("wrong");
  await click(page, "Show private key");
  await expect(page.getByText("That password is not right.")).toBeVisible();
  await input(page, "Password").fill(PASSWORD);
  await click(page, "Show private key");
  await click(page, "Copy");
  await expect.poll(() => desktop.clipboard === "11".repeat(32)).toBe(true);
  await click(page, "Done");
  await click(page, "Remove wallet");
  await expect(page.getByText(/This deletes the wallet/)).toBeVisible();
  await click(page, "Remove wallet");
  await expect(page.getByText("I already have a wallet")).toBeVisible();
  expect(desktop.vault.has("xian_wallet_state")).toBe(false);
});
