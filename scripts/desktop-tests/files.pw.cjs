const { test, expect, PASSWORD, click, importKey, setPassword, finishSetup } = require("./wallet.cjs");

const backupPassword = "another test password";
const account = desktop => JSON.parse(desktop.vault.get("xian_wallet_state")).accounts[0].publicKey;

async function backup(page) {
  await click(page, "Settings");
  await click(page, "Encrypted backup");
  await setPassword(page, backupPassword, "Backup password");
  await click(page, "Export backup");
}

test("a failed clipboard copy can be retried without losing the backup", async ({ desktop, page }) => {
  await desktop.open();
  await importKey(page);
  await backup(page);
  desktop.clipboardBlocked = true;
  await click(page, "Copy");
  await expect(page.getByText("Could not copy to the clipboard.")).toBeVisible();
  expect(desktop.clipboard).toBe("");
  desktop.clipboardBlocked = false;
  await click(page, "Copy");
  await expect(page.getByText("Encrypted backup copied.")).toBeVisible();
  expect(JSON.parse(desktop.clipboard).kind).toBe("xian-wallet-backup");
});

test("cancel the picker, reject an account file, then replace only after a second confirmation", async ({ desktop, page }) => {
  await desktop.open();
  await importKey(page);
  const original = account(desktop);
  await backup(page);
  await click(page, "Save file");
  await expect(page.getByText("Backup saved.")).toBeVisible();
  const file = desktop.file;

  desktop.vault.clear();
  await page.reload();
  await click(page, "Create wallet");
  await setPassword(page);
  await click(page, "Create wallet");
  await click(page, "Later");
  await finishSetup(page);
  const second = account(desktop);
  expect(second).not.toBe(original);
  await click(page, "Settings");
  await click(page, "Encrypted backup");
  await click(page, "Replace this wallet with a backup");
  desktop.file = null;
  await click(page, "Choose backup file");
  await expect(page.getByText("Choose backup file")).toBeVisible();
  desktop.file = { name: "account.json", contents: '{"kind":"xian-account-master-encrypted"}' };
  await click(page, "Choose backup file");
  await expect(page.getByText("This file holds one account. Open it under Settings, Accounts.")).toBeVisible();
  desktop.file = file;
  await click(page, "Choose backup file");
  await expect(page.getByText(file.name)).toBeVisible();
  await page.getByLabel("Password of that backup").fill(backupPassword);
  await click(page, "Import backup");
  await click(page, "Cancel");
  expect(account(desktop)).toBe(second);
  await click(page, "Import backup");
  await click(page, "Replace");
  await expect.poll(() => account(desktop)).toBe(original);
  await page.reload();
  const password = page.getByLabel("Password", { exact: true });
  await password.fill(PASSWORD);
  await click(page, "Unlock");
  await expect(page.getByText("That password is not right.")).toBeVisible();
  await password.fill(backupPassword);
  await click(page, "Unlock");
  await expect(page.getByText("Settings", { exact: true })).toBeVisible();
});
