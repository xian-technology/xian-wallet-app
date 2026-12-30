const { createHash } = require("node:crypto");
const { decodeSubmittedTransaction } = require("@xian-tech/client");
const { expect, click, setPassword } = require("./wallet.cjs");

// The public test vector in src/__tests__/account-setup.test.tsx.
const phrase = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const sender = "e6bfc2f1d27cc4e016a23b4426244acc820eb670ba16f831d2d7a7c78addcb4d";
const recipient = "ab".repeat(32);

function query(path, values) {
  if (path.startsWith("/simulate_tx/")) {
    const call = JSON.parse(Buffer.from(path.split("/").at(-1), "hex").toString());
    const result = values[`${call.contract}.${call.function}`] ?? null;
    return { status: 0, chi_used: 50, result };
  }
  return values[path] ?? null;
}

function read(url, values) {
  const network = "strict-test";
  if (url.pathname === "/status") return { node_info: { network } };
  if (url.pathname === "/genesis") return { genesis: { chain_id: network } };
  if (url.pathname === "/tx") return {
    hash: url.searchParams.get("hash").slice(2), height: "1", tx_result: { code: 0, log: "" }
  };
  const path = (url.searchParams.get("path") ?? "").replaceAll('"', "");
  const answer = query(path, values);
  const bytes = typeof answer === "string" ? answer : JSON.stringify(answer);
  return { response: {
    code: 0,
    info: answer === "True" ? "bool" : undefined,
    value: answer === null ? "AA==" : Buffer.from(bytes).toString("base64")
  } };
}

// Intercept the SDK's transport at the webview boundary. Collect the bytes
// actually submitted so assertions exercise review, signing and encoding.
async function openFundedAccount(page, desktop, extra = {}) {
  const values = {
    "/get/_accounts.policy": { version: 2, transition_chi: 1000, enrollment_open: true },
    ["/get/currency.balances:" + sender]: { __fixed__: "100" },
    ["/get_next_nonce/" + sender]: "0",
    "/get/chi_cost.S:value": "500",
    "/contract_methods/con_votes": [{ name: "cast", arguments: [{ name: "choice", type: "str" }] }],
    ...extra
  };
  const sent = [];
  await page.route("http://127.0.0.1:26657/**", async route => {
    const headers = { "Access-Control-Allow-Origin": "*" };
    const request = route.request();
    if (!request.postData()) {
      return route.fulfill({ json: { result: read(new URL(request.url()), values) }, headers });
    }
    const { id, params } = request.postDataJSON();
    const wire = Buffer.from(params.tx, "base64");
    const tx = decodeSubmittedTransaction(wire, "xian_vm_v2").payload;
    sent.push(tx);
    values["/get_next_nonce/" + sender] = String(sent.length);
    if (tx.function === "approve") {
      values[`/get/currency.approvals:${sender}:${tx.kwargs.to}`] = tx.kwargs.amount;
    }
    const hash = createHash("sha256").update(wire).digest("hex").toUpperCase();
    return route.fulfill({ json: { id, jsonrpc: "2.0", result: { code: 0, hash } }, headers });
  });
  await desktop.open();
  await click(page, "I already have a wallet");
  await click(page, "Recovery phrase");
  await page.getByLabel("Recovery phrase", { exact: true }).fill(phrase);
  await setPassword(page);
  await click(page, "Import recovery phrase");
  await expect(page.getByText(sender.slice(0, 8) + "…" + sender.slice(-6))).toBeVisible({ timeout: 15_000 });
  return sent;
}

module.exports = { openFundedAccount, sender, recipient };
