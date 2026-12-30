const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const { once } = require("node:events");
const { createServer } = require("node:http");
const path = require("node:path");
const { rpcFixture, sender, recipient, phrase } = require("../desktop-tests/network.cjs");

function serveNode(respond) {
  return createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "http://tauri.localhost");
    res.setHeader("Access-Control-Allow-Headers", "content-type");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    if (req.method === "OPTIONS") return res.writeHead(204).end();
    const data = [];
    for await (const chunk of req) data.push(chunk);
    const body = data.length ? JSON.parse(Buffer.concat(data)) : null;
    const url = new URL(req.url, "http://127.0.0.1:26657");
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(respond(url, body)));
  });
}

async function online() {
  const { sent, respond } = rpcFixture();
  const server = serveNode(respond);
  server.listen(26657, "127.0.0.1");
  await once(server, "listening");
  try {
    const child = execFile("powershell.exe", ["-NoProfile", "-File", path.join(__dirname, "online.ps1")], {
      env: { ...process.env, XIAN_TEST_PHRASE: phrase, XIAN_TEST_SENDER: sender, XIAN_TEST_RECIPIENT: recipient },
      timeout: 120_000
    });
    child.stdout.pipe(process.stdout);
    child.stderr.pipe(process.stderr);
    const [exit] = await once(child, "close");
    assert.equal(exit, 0);
    assert.equal(sent.length, 1);
    const [tx] = sent;
    assert.equal(tx.sender, sender);
    assert.equal(tx.contract, "currency");
    assert.equal(tx.function, "transfer");
    assert.equal(tx.kwargs.to, recipient);
    assert.equal(tx.kwargs.amount.__fixed__, "1.25");
    console.log("The SDK decoded one transfer matching the last review");
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
online().catch(error => { console.error(error); process.exitCode = 1; });
