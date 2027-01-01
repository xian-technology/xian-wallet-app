const { test, expect, click } = require("./wallet.cjs");
const { openFundedAccount, sender, recipient } = require("./network.cjs");

const market = {
  "/contract_methods/con_dex": [{ name: "swapExactTokensForTokens", arguments: [] }],
  "/get/con_pairs.pairs_num": "1",
  "/get/con_pairs.pairs:1:token0": "currency",
  "/get/con_pairs.pairs:1:token1": "con_test",
  "/get/con_pairs.pairs:1:reserve0": "1000",
  "/get/con_pairs.pairs:1:reserve1": "1000",
  "/get/con_pairs.pairs:1:totalSupply": "1000",
  "/get/currency.metadata:token_symbol": "XIAN",
  "/get/con_test.metadata:token_symbol": "TEST"
};

test("receive shows the strict address and QR, send rejects self and signs the edited recipient", async ({ desktop, page }) => {
  const sent = await openFundedAccount(page, desktop);
  await click(page, "Receive");
  await expect(page.locator("svg[width='208']")).toBeVisible();
  await click(page, "Copy address");
  await expect.poll(() => desktop.clipboard).toBe(sender);
  await page.getByRole("link", { name: /back/i }).first().click();
  await click(page, "Send");
  const to = page.getByLabel("To", { exact: true });
  await to.fill(sender);
  await page.getByLabel("Amount", { exact: true }).fill("1.25");
  await click(page, "Review");
  await expect(page.getByText("You can't send tokens to your own address.")).toBeVisible();
  await to.fill("cd".repeat(32));
  await click(page, "Review");
  await click(page, "Edit");
  await to.fill(recipient.toUpperCase());
  await click(page, "Review");
  await expect(page.getByText(recipient)).toBeVisible();
  expect(sent).toHaveLength(0);
  await click(page, "Send transaction");
  await expect(page.getByText("Transaction finalized.")).toBeVisible({ timeout: 10_000 });
  expect(sent).toMatchObject([{ sender, contract: "currency", function: "transfer", kwargs: { to: recipient, amount: { __fixed__: "1.25" } } }]);
  await click(page, "Activity");
  await page.getByRole("button", { name: /Send 1\.25 XIAN/ }).click();
  await expect(page.getByText("Receipt", { exact: true })).toBeVisible();
});

test("load contract methods, reject invalid chi, review and sign the chosen argument", async ({ desktop, page }) => {
  const sent = await openFundedAccount(page, desktop);
  await click(page, "Send");
  await click(page, "Contract call");
  await page.getByLabel("Contract", { exact: true }).fill("con_votes");
  await click(page, "cast");
  await page.getByLabel("choice (str)").fill("approve");
  const chi = page.getByLabel("Chi limit");
  await chi.fill("0");
  await click(page, "Review transaction");
  await expect(page.getByText("Chi must be a positive integer.")).toBeVisible();
  await chi.fill("");
  await click(page, "Review transaction");
  await expect(page.getByText("approve", { exact: true })).toBeVisible();
  await click(page, "Send transaction");
  await expect(page.getByText("Transaction finalized.")).toBeVisible({ timeout: 10_000 });
  expect(sent).toMatchObject([{ sender, contract: "con_votes", function: "cast", kwargs: { choice: "approve" } }]);
});

test("quote a swap, grant an allowance, then separately review and sign the swap", async ({ desktop, page }) => {
  const sent = await openFundedAccount(page, desktop, market);
  await page.getByRole("button", { name: /Swap/ }).click();
  const amount = page.getByLabel("You pay", { exact: true });
  const panel = amount.locator("../..");
  const idle = await panel.evaluate(el => getComputedStyle(el).borderColor);
  await amount.fill("2");
  await expect(panel).not.toHaveCSS("border-color", idle);
  await amount.blur();
  await expect(panel).toHaveCSS("border-color", idle);
  await click(page, "Approve XIAN");
  await expect(page.getByText("Review swap", { exact: true })).toBeVisible();
  expect(sent).toMatchObject([{ sender, contract: "currency", function: "approve", kwargs: { to: "con_dex" } }]);
  await click(page, "Review swap");
  await expect(page.getByText("Swap summary")).toBeVisible();
  await click(page, "Send swap");
  await expect(page.getByText("Swap finalized.")).toBeVisible();
  expect(sent[1]).toMatchObject({ sender, contract: "con_dex", function: "swapExactTokensForTokens" });
});

test("check a name, approve the price and register the normalized spelling", async ({ desktop, page }) => {
  const sent = await openFundedAccount(page, desktop, {
    "/get/con_nameservice.enabled": "True",
    "/get/con_nameservice.mint_price": 5,
    "/get/con_nameservice.registration_period": 365
  });
  await click(page, "Settings");
  await click(page, "Names");
  await page.getByLabel("Name", { exact: true }).fill("Alice");
  await click(page, "Look up");
  await expect(page.getByText("This name is free")).toBeVisible();
  await click(page, "Approve 5 XIAN");
  await click(page, "Register name");
  await expect.poll(() => sent.length).toBe(2);
  expect(sent).toMatchObject([
    { sender, contract: "currency", function: "approve", kwargs: { to: "con_nameservice" } },
    { sender, contract: "con_nameservice", function: "mint_name", kwargs: { name: "alice" } }
  ]);
});

test("approve a validator allowance and sign a delegation only after review", async ({ desktop, page }) => {
  const sent = await openFundedAccount(page, desktop, {
    "/contract_methods/validators": [{ name: "get_validators_page", arguments: [] }],
    "validators.get_policy_config": {
      unbonding_period_days: 14, selection_mode: "manual", min_self_bond: 100000, min_total_bond: 500000
    },
    "validators.get_validators_page": { validators: [{
      moniker: "Berlin", account: recipient, commission_bps: 725, total_bond: 600000,
      status: "active", pending_slash_count: 0, active: true, meets_min_bonds: true
    }], next_cursor: null },
    "validators.get_pending_unbond_page": { unbonds: [], next_cursor: null }
  });
  await click(page, "Settings");
  await click(page, "Staking");
  await click(page, "Stake XIAN");
  await click(page, "Berlin");
  const address = page.getByText(recipient, { exact: true });
  await expect(address).toBeVisible();
  await expect.poll(() => address.evaluate(node =>
    node.getBoundingClientRect().right <= window.innerWidth && node.scrollWidth <= node.clientWidth + 1
  )).toBe(true);
  await click(page, "Stake here");
  await page.getByLabel("Amount in XIAN").fill("12.5");
  await click(page, "Next");
  await expect(page.getByText(/takes 14 days/)).toBeVisible();
  expect(sent).toHaveLength(0);
  await click(page, "Allow this amount");
  await expect(page.getByText(/Step 2 of 2/)).toBeVisible();
  await click(page, "Stake");
  await expect.poll(() => sent.length).toBe(2);
  expect(sent).toMatchObject([
    { sender, contract: "currency", function: "approve", kwargs: { to: "validators" } },
    { sender, contract: "validators", function: "delegate", kwargs: { validator: recipient, amount: { __fixed__: "12.5" } } }
  ]);
});

test("unlock a standalone account backup, keep its original address and sign as that account", async ({ desktop, page }) => {
  const { createAccountMaster, exportAccountMaster } = require("@xian-tech/client");
  const account = createAccountMaster("xian-local-1", undefined, 0, "77".repeat(32), 2, 3);
  const filePassword = "test account password";
  const sent = await openFundedAccount(page, desktop, {
    ["/get/_accounts.records:" + account.sender]: account.record,
    ["/get/currency.balances:" + account.sender]: { __fixed__: "100" }
  });
  await click(page, "Settings");
  await click(page, "Accounts");
  await click(page, "Open an account from a file");
  desktop.file = { name: "account.json", contents: await exportAccountMaster(account, filePassword) };
  await click(page, "Choose backup file");
  await page.getByLabel("Its password").fill(filePassword);
  await click(page, "Open the account");
  await expect(page.getByText("Your account is here")).toBeVisible();
  await click(page, "Done");
  await click(page, "Home");
  await click(page, "Send");
  await page.getByLabel("To", { exact: true }).fill(recipient);
  await page.getByLabel("Amount", { exact: true }).fill("1");
  await click(page, "Review");
  await click(page, "Send transaction");
  await expect(page.getByText("Transaction finalized.")).toBeVisible();
  expect(sent).toMatchObject([{ sender: account.sender, contract: "currency", function: "transfer" }]);
});
