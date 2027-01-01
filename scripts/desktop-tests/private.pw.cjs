const { privateXianInvoiceFingerprint } = require("@xian-tech/client/matrict-product");
const { test, expect, click, importKey } = require("./wallet.cjs");

const password = "separate test password";
const profile = {
  version: 1, trust: "validating-node", rpc_url: "http://127.0.0.1:26657/",
  chain_id: "xian-local-1", first_block_hash: "1".repeat(64), pool_id: "2".repeat(64)
};

// Give the SDK an empty, committed pool. The real private engine must create,
// encrypt and open the wallet and use its WASM prover to issue the invoice.
async function emptyPool(route) {
  const request = route.request();
  if (request.method() !== "POST") return route.abort();
  const { id, method, params } = request.postDataJSON();
  let result;
  if (method === "block") {
    result = {
      block: { header: { chain_id: profile.chain_id, height: params.height } },
      block_id: { hash: profile.first_block_hash }
    };
  } else if (method === "abci_query" && params.path === "/matrict/status") {
    const status = {
      enabled: true, suite: "xian-matrict-n50-v1", chain_id: profile.chain_id,
      pool_id: profile.pool_id, height: 7, app_hash: "3".repeat(64), note_count: 0, serial_count: 0
    };
    result = { response: { code: 0, height: "7", value: Buffer.from(JSON.stringify(status)).toString("base64") } };
  } else return route.abort();
  return route.fulfill({ json: { id, jsonrpc: "2.0", result }, headers: { "Access-Control-Allow-Origin": "*" } });
}

async function openPrivate(page) {
  await importKey(page);
  await click(page, "Settings");
  await click(page, "Private XIAN");
  const frame = page.locator("iframe[sandbox]");
  await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
  await expect(frame).toBeHidden();
}

const ready = "Private wallet ready. Save its backup under Manage.";

async function createPrivate(page, desktop) {
  await desktop.open();
  await openPrivate(page);
  await page.route(profile.rpc_url, emptyPool);
  await click(page, "Turn on private XIAN");
  const secret = page.getByLabel("Private wallet password");
  await secret.fill(password);
  await click(page, "Create private wallet");
  await expect(page.getByText(ready)).toBeVisible();
  return secret;
}

test("private XIAN creates, checks balance, exports and restores a protected wallet offline", async ({ desktop, page }) => {
  const secret = await createPrivate(page, desktop);
  await expect(secret).toHaveValue("");
  await secret.fill(password);
  await click(page, "Show balance");
  await expect(page.getByText("Checked at block 7.")).toBeVisible();
  await click(page, "Save encrypted backup");
  await expect(page.getByText("Backup saved.")).toBeVisible();
  expect(JSON.parse(desktop.file.contents).format).toBe("xian-matrict-wallet-v1");
  expect(desktop.file.contents).not.toContain(password);

  await page.unroute(profile.rpc_url, emptyPool);
  desktop.vault.clear();
  await page.reload();
  await openPrivate(page);
  await click(page, "Use a profile from the node operator");
  await page.getByLabel("Network profile (JSON)").fill(JSON.stringify(profile));
  await secret.fill("wrong password");
  await click(page, "Restore offline with this profile");
  await expect(page.getByText("That password is not right, or the backup belongs to another network.")).toBeVisible();
  await secret.fill(password);
  await click(page, "Restore offline with this profile");
  await expect(page.getByText(ready)).toBeVisible();
});

test("private XIAN issues an invoice and accepts the matching file and clipboard", async ({ desktop, page }) => {
  const secret = await createPrivate(page, desktop);
  await page.getByRole("tab", { name: "Receive" }).click();
  await secret.fill(password);
  await click(page, "New invoice");
  await click(page, "Share invoice file");
  await expect.poll(() => desktop.file?.name).toBe("xian-private-invoice.xmi");
  const invoice = desktop.file.contents;
  expect(invoice.startsWith("xmi1:")).toBe(true);
  await expect(page.getByText(privateXianInvoiceFingerprint(invoice))).toBeVisible();
  await click(page, "Copy full invoice");
  await expect.poll(() => desktop.clipboard === invoice).toBe(true);
  await page.getByRole("tab", { name: "Send" }).click();
  const recipient = page.getByLabel("Invoice of the receiver");
  await click(page, "Open invoice file");
  await expect(recipient).toHaveValue(invoice);
  await recipient.fill("");
  await click(page, "Paste invoice");
  await expect(recipient).toHaveValue(invoice);
  desktop.file.contents = "x".repeat(32 * 1024 + 1);
  await click(page, "Open invoice file");
  await expect(page.getByText(/at most 32 KiB/)).toBeVisible();
  await expect(recipient).toHaveValue(invoice);
});
