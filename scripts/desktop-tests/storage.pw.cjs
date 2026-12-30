const { test, expect, click, importKey } = require("./wallet.cjs");

const warning = "Cannot safely open or save wallet data.";

test("an inaccessible vault never offers setup or replaces the old wallet", async ({ desktop, page }) => {
  desktop.vault.set("xian_wallet_state", "unreadable");
  desktop.vault.get = () => { throw Error("Read error"); };
  await desktop.open();
  await expect(page.getByText(warning, { exact: false })).toBeVisible();
  await expect(page.getByText("I already have a wallet")).toHaveCount(0);
  expect([...desktop.vault.values()]).toEqual(["unreadable"]);
});

test("a failed save closes the unlocked UI until the next launch", async ({ desktop, page }) => {
  await desktop.open();
  await importKey(page);
  await click(page, "Settings");
  await click(page, "Contacts");
  await page.getByLabel("Name", { exact: true }).fill("Ada");
  await page.getByLabel("Address", { exact: true }).fill("AB".repeat(32));
  desktop.vault.set = () => { throw Error("Disk full"); };
  await click(page, "Save contact");
  await expect(page.getByText(warning, { exact: false })).toBeVisible();
  await expect(page.getByText("Save contact")).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("Unlock", { exact: true }).last()).toBeVisible();
});
