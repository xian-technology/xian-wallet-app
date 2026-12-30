export const MAX_PAIRING_LENGTH = 8192;

/** Restrict external protocol activations to the route issued by the web SDK. */
function fromDesktopLink(link: string): string | null {
  if (!/^xianwallet:\/\/wc\/?\?/i.test(link)) return null;
  const values = new URL(link).searchParams.getAll("uri");
  return values.length === 1 ? values[0] : null;
}

function validCredentials(query: URLSearchParams): boolean {
  const keys = query.getAll("symKey");
  const relays = query.getAll("relay-protocol");
  if (keys.length !== 1 || !/^[a-f0-9]{64}$/i.test(keys[0])) return false;
  return relays.length === 1 && relays[0] === "irn";
}

/** Preserve the encoded WalletConnect query, including any escaped method names. */
export function desktopPairingUri(input: string, fromOS = false): string | null {
  if (input.length > MAX_PAIRING_LENGTH) return null;
  const text = input.trim();
  const uri = !fromOS && text.startsWith("wc:") ? text : fromDesktopLink(text);
  if (!uri || !/^wc:[a-f0-9]{64}@2\?[^\s#]+$/i.test(uri)) return null;
  const query = new URLSearchParams(uri.slice(uri.indexOf("?")));
  return validCredentials(query) ? uri : null;
}
