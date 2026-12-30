import { PrivateEngineBridge } from "./bridge";

type Attach = (bridge: PrivateEngineBridge | null) => void;

function bindPort(port: MessagePort, attach: Attach, stop: () => void) {
  const bridge = new PrivateEngineBridge((...parts) => port.postMessage(parts));
  port.onmessageerror = stop;
  port.onmessage = ({ data }) => {
    const wasReady = bridge.ready;
    bridge.receive(data);
    if (!wasReady && bridge.ready) attach(bridge);
  };
  return () => {
    port.onmessage = null;
    port.onmessageerror = null;
    port.close();
    bridge.close();
  };
}

/** Only the first port offered by our opaque, script-only frame receives requests. */
export function startDesktopEngine(html: string, attach: Attach): () => void {
  const frame = document.createElement("iframe");
  frame.hidden = true;
  frame.setAttribute("sandbox", "allow-scripts");
  // srcdoc keeps WebCrypto available on Chromium. The embedded CSP blocks networking.
  frame.srcdoc = html;

  let disconnect: (() => void) | undefined;

  function stop() {
    window.removeEventListener("message", connect);
    disconnect?.();
    attach(null);
    frame.remove();
  }

  function connect(event: MessageEvent) {
    if (
      event.source !== frame.contentWindow ||
      event.origin !== "null" ||
      event.data !== "xian-private-engine" ||
      event.ports.length !== 1
    ) return;
    window.removeEventListener("message", connect);
    disconnect = bindPort(event.ports[0], attach, stop);
  }
  window.addEventListener("message", connect);
  document.body.appendChild(frame);
  return stop;
}
