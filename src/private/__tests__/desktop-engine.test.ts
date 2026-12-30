/** @jest-environment jsdom */
import { MessageChannel, type MessagePort } from "node:worker_threads";
import type { PrivateEngineBridge } from "../bridge";
import { startDesktopEngine } from "../desktop-engine";

const request = {
  version: 1 as const,
  op: "restore" as const,
  scope: { chain_id: "local", pool: "con_native_shielded_pool", pool_id: "a".repeat(64) },
  password: "example password",
};

it("accepts only the sandbox's first port, rejects interrupted work and removes the frame", async () => {
  const { port1, port2 } = new MessageChannel();
  const attached: (PrivateEngineBridge | null)[] = [];
  const stop = startDesktopEngine("<!doctype html>", (bridge) => attached.push(bridge));
  try {
    const frame = document.querySelector("iframe")!;
    expect(frame.hidden).toBe(true);
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.srcdoc).toBe("<!doctype html>");

    function offer(source: Window | null, origin: string, data: string, ports: MessagePort[]) {
      const event = new MessageEvent("message", { source, origin, data });
      // JSDOM has no MessageChannel. Transfer Node's real MessagePorts.
      window.dispatchEvent(Object.defineProperty(event, "ports", { value: ports }));
    }
    const handshake = "xian-private-engine";
    const ports = [port1];
    offer(window, "null", handshake, ports);
    offer(frame.contentWindow, "https://example.com", handshake, ports);
    offer(frame.contentWindow, "null", "unexpected", ports);
    offer(frame.contentWindow, "null", handshake, []);
    expect(port1.onmessage).toBeNull();

    offer(frame.contentWindow, "null", handshake, ports);
    offer(frame.contentWindow, "null", handshake, [port2]);
    expect(port2.onmessage).toBeNull();
    port2.postMessage('{"ready":true}');
    await new Promise<void>((resolve) => port1.once("message", () => resolve()));
    const bridge = attached[0]!;
    const result = bridge.execute(request);
    const [id, chunk, end] = await new Promise<[string, string, boolean]>((resolve) => port2.once("message", resolve));
    expect(JSON.parse(chunk)).toEqual(request);
    expect(end).toBe(true);
    port2.postMessage(JSON.stringify({ id, chunk: '{"ok":true}', end: true }));
    await expect(result).resolves.toEqual({ ok: true });
    const pending = bridge.execute(request);
    stop();
    await expect(pending).rejects.toThrow("closed");
    expect(port1.onmessage).toBeNull();
    expect(port1.onmessageerror).toBeNull();
    expect(attached).toEqual([bridge, null]);
    expect(document.querySelector("iframe")).toBeNull();
  } finally {
    stop();
    port1.close();
    port2.close();
  }
});

it("closes cleanly before the sandbox has loaded", () => {
  const attach = jest.fn();
  const stop = startDesktopEngine("<!doctype html>", attach);
  stop();
  expect(document.querySelector("iframe")).toBeNull();
  expect(attach).toHaveBeenCalledWith(null);
});
