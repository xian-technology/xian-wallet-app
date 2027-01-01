const { buildSync } = require("esbuild");
const { test, expect, click } = require("./wallet.cjs");
const { openFundedAccount, sender, recipient } = require("./network.cjs");

// A private relay delivers encrypted SDK messages between the test browser app and the wallet.
async function installRelay(...pages) {
  const backlog = new Map(), subscriptions = new Map();
  let next = 0;
  function deliver(socket, id, data) {
    socket.send(JSON.stringify({ id: ++next, jsonrpc: "2.0", method: "irn_subscription", params: { id, data } }));
  }
  function subscribe(socket, topic, ack) {
    const sub = "sub-" + ++next;
    const peers = subscriptions.get(topic) ?? new Map();
    peers.set(socket, sub);
    subscriptions.set(topic, peers);
    if (ack) ack(sub);
    for (const data of backlog.get(topic) ?? []) deliver(socket, sub, data);
    backlog.delete(topic);
  }
  function publish(socket, topic, message) {
    const data = { topic, message, publishedAt: Date.now() };
    const peers = [...(subscriptions.get(topic) ?? [])].filter(([peer]) => peer !== socket);
    if (!peers.length) backlog.set(topic, [...(backlog.get(topic) ?? []), data]);
    for (const [peer, sub] of peers) deliver(peer, sub, data);
  }
  for (const page of pages) await page.routeWebSocket(/^wss:\/\/relay\.walletconnect\.(org|com)\//, socket => {
    socket.onMessage(message => {
      const { id, method, params } = JSON.parse(String(message));
      if (!method) return;
      const ack = result => socket.send(JSON.stringify({ id, jsonrpc: "2.0", result }));
      const { topic } = params;
      if (method === "irn_subscribe") {
        subscribe(socket, topic, ack);
      } else {
        ack(true);
        if (method === "irn_publish") publish(socket, topic, params.message);
        if (method === "wc_proposeSession") {
          subscribe(socket, params.pairingTopic);
          publish(socket, params.pairingTopic, params.sessionProposal);
        }
        if (method === "wc_approveSession") {
          subscribe(socket, params.sessionTopic);
          publish(socket, params.pairingTopic, params.sessionProposalResponse);
          publish(socket, params.sessionTopic, params.sessionSettlementRequest);
        }
      }
    });
  });
}

async function startSite(site) {
  const url = "http://127.0.0.1:39102/";
  await site.route(url, route => route.fulfill({ contentType: "text/html", body: "<title>Local test site</title>" }));
  await site.goto(url);
  const sdk = buildSync({
    stdin: { resolveDir: __dirname, contents: 'import SignClient from "@walletconnect/sign-client"; window.SignClient = SignClient;' },
    bundle: true, write: false
  });
  await site.addScriptTag({ content: sdk.outputFiles[0].text });
  return site.evaluate(async () => {
    window.client = await SignClient.init({
      projectId: "a".repeat(32),
      metadata: { name: "Test site", url: location.origin, description: "Test site", icons: [] }
    });
    const { uri, approval } = await client.connect({
      optionalNamespaces: { xian: { methods: ["xian_sendCall"], chains: ["xian:xian-local-1"], events: [] } }
    });
    approval().then(session => window.session = session, error => window.error = error.message);
    return uri;
  });
}

test("pairs a real browser site, rejects then signs a transfer, and disconnects", async ({ context, page, desktop }) => {
  const site = await context.newPage();
  await installRelay(page, site);
  const sent = await openFundedAccount(page, desktop);
  desktop.clipboard = await startSite(site);
  await click(page, "Apps");
  await click(page, "Connect");
  await click(page, "Paste");
  await click(page, "Pair");
  await expect(page.getByText("Connect Test site?")).toBeVisible();
  await click(page, "Connect");
  await expect.poll(() => site.evaluate(() => window.error ?? window.session?.namespaces.xian.accounts)).toEqual(["xian:xian-local-1:" + sender]);
  const request = () => site.evaluate(to => {
    const intent = { contract: "currency", function: "transfer", kwargs: { amount: 1, to }, chi: 1000 };
    window.reply = client.request({
      topic: session.topic, chainId: "xian:xian-local-1", request: { method: "xian_sendCall", params: { intent } }
    }).catch(error => error.code);
  }, recipient);
  await request();
  await click(page, "Reject");
  expect(await site.evaluate(() => window.reply)).toBe(4100);
  expect(sent).toHaveLength(0);
  await request();
  await click(page, "Approve");
  expect(await site.evaluate(() => window.reply)).toMatchObject({ submitted: true });
  expect(sent).toMatchObject([{ sender, function: "transfer", kwargs: { to: recipient } }]);
  await page.getByLabel("Manage Test site").click();
  await click(page, "Disconnect");
  await expect.poll(() => site.evaluate(() => client.session.length)).toBe(0);
});
