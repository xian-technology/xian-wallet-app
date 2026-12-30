// This file runs only inside the local wallet WebView with all network access disabled.
import {
  createMatRiCTProver,
  executeMatRiCTWallet,
} from "@xian-tech/client/matrict";
import wasm from "@xian-tech/client/matrict/prover.wasm";
let prover;
let incoming = null;
let running = false;
let channel = globalThis.ReactNativeWebView;
const send = (value) => channel.postMessage(JSON.stringify(value));
const CHUNK = 32768;
async function execute(id, source) {
  try {
    const request = JSON.parse(source);
    prover ??= createMatRiCTProver(wasm);
    const response = await executeMatRiCTWallet(request, {
      prover: await prover,
    });
    const reply = JSON.stringify(response);
    for (let i = 0; i < reply.length; i += CHUNK)
      send({
        id,
        chunk: reply.slice(i, i + CHUNK),
        end: i + CHUNK >= reply.length,
      });
  } catch {
    send({ id, error: "Local private wallet engine failed" });
  } finally {
    running = false;
  }
}
globalThis.xianPrivateChunk = (id, part, end) => {
  if (
    running ||
    typeof id !== "string" ||
    typeof part !== "string" ||
    typeof end !== "boolean"
  )
    return;
  if (!incoming) incoming = { id, parts: [] };
  if (incoming.id !== id) return;
  incoming.parts.push(part);
  if (end) {
    const source = incoming.parts.join("");
    incoming = null;
    running = true;
    void execute(id, source);
  }
};
if (!channel) {
  // Desktop hands the parent a fresh port. Nothing sensitive uses window messages.
  const { port1, port2 } = new MessageChannel();
  channel = port1;
  port1.onmessage = ({ data }) => {
    if (Array.isArray(data) && data.length === 3)
      globalThis.xianPrivateChunk(...data);
  };
  globalThis.parent.postMessage("xian-private-engine", "*", [port2]);
}
send({ ready: true });
