import { getCurrent, onOpenUrl } from "@tauri-apps/plugin-deep-link";
import { desktopPairingUri } from "../desktop/walletconnect-input";

export const walletDescription = "Xian desktop wallet";

/** Subscribe before reading the initial link so neither a missed nor a late launch URL wins. */
export function watchAppLinks(arrived: (uri: string) => void): () => void {
  let active = true;
  let received = false;
  let unsubscribe: (() => void) | undefined;
  const receive = (links: string[]) => {
    if (!active) return;
    for (const link of links) {
      const uri = desktopPairingUri(link, true);
      if (uri) {
        received = true;
        arrived(uri);
      }
    }
  };
  void onOpenUrl(receive).then(async (stop) => {
    if (!active) return stop();
    unsubscribe = stop;
    const initial = await getCurrent();
    if (!received && initial) receive(initial);
  }).catch(() => {
    // Operating system link handling is optional. Pasting and QR images still work.
  });
  return () => {
    active = false;
    unsubscribe?.();
  };
}
