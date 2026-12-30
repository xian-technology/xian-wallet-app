const { test, expect, importKey, click, PASSWORD } = require("./wallet.cjs");
const QRCode = require("qrcode");

const uri = `wc:${"a".repeat(64)}@2?relay-protocol=irn&symKey=${"b".repeat(64)}`;

test("opens help and explorer in the system browser and keeps the local wallet page", async ({ page, desktop }) => {
  await desktop.open();
  const origin = new URL(page.url()).origin;
  await importKey(page);
  await click(page, "Settings");
  await click(page, "Help and guides");
  await click(page, "Block explorer");
  await expect.poll(() => desktop.links).toEqual([
    "https://docs.xian.technology/tools/xian-wallet-mobile",
    "http://127.0.0.1:8080"
  ]);
  expect(new URL(page.url()).origin).toBe(origin);
  await expect(page.getByText("Lock wallet")).toBeVisible();
});

test("rejects unrelated input, reads pairing links from paste and QR images, forgets the code on close", async ({ page, desktop }) => {
  await desktop.open();
  await importKey(page);
  await click(page, "Apps");
  await click(page, "Connect");
  const field = page.getByLabel("WalletConnect URI", { exact: true });
  await field.fill("not a pairing code");
  await click(page, "Pair");
  await expect(page.getByText("No WalletConnect URI found.")).toBeVisible();
  desktop.clipboard = uri;
  await click(page, "Paste");
  await expect(field).toHaveValue(uri);
  await field.fill("");
  const input = page.locator("input[type=file]");
  const image = async text => input.setInputFiles({
    name: "code.png", mimeType: "image/png", buffer: await QRCode.toBuffer(text, { scale: 6 })
  });
  await input.setInputFiles({ name: "code.svg", mimeType: "image/svg+xml", buffer: Buffer.from("<svg/>") });
  await expect(page.getByText("Choose a PNG or JPEG up to 10 MB.")).toBeVisible();
  await input.setInputFiles({ name: "code.png", mimeType: "image/png", buffer: Buffer.from("corrupt") });
  await expect(page.getByText("Could not read the image.")).toBeVisible();
  await image("https://unrelated.example");
  await expect(page.getByText("No WalletConnect URI found.")).toBeVisible();
  await image("xianwallet://wc?uri=" + encodeURIComponent(uri));
  await expect(field).toHaveValue(uri);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await click(page, "Connect");
  await expect(field).toHaveValue("");
  expect(desktop.links).toEqual([]);
});

// Drive the actual WalletKit client. A local relay only acknowledges subscriptions.
test("opens startup and runtime WalletConnect links exactly once after unlocking", async ({ page, desktop }) => {
  const topics = [];
  await page.routeWebSocket(/^wss:\/\/relay\.walletconnect\.(org|com)\//, socket => {
    socket.onMessage(message => {
      const { id, method, params } = JSON.parse(String(message));
      if (method === "irn_subscribe") topics.push(params.topic);
      socket.send(JSON.stringify({ id, jsonrpc: "2.0", result: method === "irn_subscribe" ? "test-subscription" : true }));
    });
  });
  const link = topic => "xianwallet://wc?uri=" + encodeURIComponent(uri.replace("a".repeat(64), topic.repeat(64)));
  desktop.startUrls = [link("a")];
  await desktop.open();
  await importKey(page);
  await expect.poll(() => topics).toEqual(["a".repeat(64)]);
  await click(page, "Settings");
  await click(page, "Lock wallet");
  const password = page.getByLabel("Password", { exact: true });
  await expect(password).toBeVisible();
  await desktop.emit("deep-link://new-url", [link("b")]);
  await desktop.emit("deep-link://new-url", ["xianwallet://"]);
  expect(topics).toEqual(["a".repeat(64)]);
  await password.fill(PASSWORD);
  await click(page, "Unlock");
  await expect.poll(() => topics).toEqual(["a".repeat(64), "b".repeat(64)]);
});
