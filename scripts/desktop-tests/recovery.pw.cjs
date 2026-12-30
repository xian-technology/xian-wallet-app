const { test, expect, PASSWORD, click, importKey, setPassword, finishSetup } = require("./wallet.cjs");

const BACKUP_PASSWORD = "another test password";

test("assistive technology announces the wallet title and readable import options", async ({ desktop, page }) => {
  await desktop.open();
  await click(page, "I already have a wallet");
  await expect(page).toHaveTitle("Xian Wallet");
  await expect(page.getByRole("button", { name: /Private key/ })).toHaveAccessibleName("Private key 64 characters, one account");
});

async function unlock(page, password) {
  await page.getByLabel("Password", { exact: true }).fill(password);
  await click(page, "Unlock");
}

test("create offline, manually lock, reject a wrong password, then require unlock again after a restart", async ({ page, desktop }) => {
  await desktop.open();
  await click(page, "Create wallet");
  await setPassword(page, "short");
  await click(page, "Create wallet");
  await expect(page.getByText("Use at least 12 characters for the password.")).toBeVisible();
  await setPassword(page);
  await click(page, "Create wallet");
  await expect(page.getByRole("button", { name: "I saved it" })).toBeDisabled();
  await click(page, "Show the words");
  await click(page, "Copy");
  await expect.poll(() => desktop.clipboard.split(" ").length).toBe(12);
  await click(page, "I saved it");
  await finishSetup(page);
  expect(desktop.vault.get("xian_wallet_state").includes(desktop.clipboard)).toBe(false);
  expect(desktop.vault.has("xian_unlocked_session")).toBe(false);
  await click(page, "Settings");
  await click(page, "Lock wallet");
  await unlock(page, "wrong");
  await expect(page.getByText("That password is not right.")).toBeVisible();
  await unlock(page, PASSWORD);
  await expect(page.getByText("Settings", { exact: true }).last()).toBeVisible();
  await page.reload();
  await expect(page.getByText("Enter your password to unlock.")).toBeVisible();
  await unlock(page, PASSWORD);
  await expect(page.getByText("Send", { exact: true })).toBeVisible();
});

test("cancel then save an encrypted backup, restore it into an empty vault and compare accounts", async ({ page, desktop }) => {
  await desktop.open();
  await importKey(page);
  const original = JSON.parse(desktop.vault.get("xian_wallet_state")).accounts[0].publicKey;
  await click(page, "Settings");
  await click(page, "Encrypted backup");
  await setPassword(page, BACKUP_PASSWORD, "Backup password");
  await click(page, "Export backup");
  desktop.cancelSave = true;
  await click(page, "Save file");
  await expect.poll(() => desktop.saveRequests).toBe(1);
  expect(desktop.file).toBeNull();
  desktop.cancelSave = false;
  await click(page, "Save file");
  await expect(page.getByText("Backup saved.")).toBeVisible();
  const backup = desktop.file;
  expect(JSON.parse(backup.contents).encryption).toMatchObject({ algorithm: "AES-256-GCM", iterations: 600_000 });
  await click(page, "Copy");
  await expect.poll(() => desktop.clipboard === backup.contents).toBe(true);

  desktop.vault.clear();
  await page.reload();
  await click(page, "I already have a wallet");
  await click(page, "Backup file");
  desktop.file = { name: "invalid.json", contents: "{}" };
  await click(page, "Choose backup file");
  await expect(page.getByText("invalid wallet backup", { exact: true })).toBeVisible();
  desktop.file = backup;
  await click(page, "Choose backup file");
  await page.getByLabel("Backup password", { exact: true }).fill("wrong");
  await click(page, "Import backup");
  await expect(page.getByText("That password is not right.")).toBeVisible();
  expect(desktop.vault.has("xian_wallet_state")).toBe(false);
  await page.getByLabel("Backup password", { exact: true }).fill(BACKUP_PASSWORD);
  await click(page, "Import backup");
  await finishSetup(page);
  expect(JSON.parse(desktop.vault.get("xian_wallet_state")).accounts[0].publicKey).toBe(original);
  await page.reload();
  await unlock(page, BACKUP_PASSWORD);
  await expect(page.getByText("Send", { exact: true })).toBeVisible();
});
