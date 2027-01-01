/** A preset can change chains without changing its id or its RPC endpoint. */
interface NetworkSelection {
  activeNetworkId?: string;
  rpcUrl?: string;
  networkPresets?: ReadonlyArray<{ id: string; chainId?: string }>;
}

export function selectedNetworkKey(state: NetworkSelection): string {
  const preset = state.networkPresets?.find((entry) => entry.id === state.activeNetworkId);
  return JSON.stringify([state.activeNetworkId, state.rpcUrl, preset?.chainId]);
}

/** Scope in-memory reads and reviews to the same account on the same network. */
export function selectedAccountKey(state: NetworkSelection & { publicKey?: string }): string {
  return JSON.stringify([state.publicKey, selectedNetworkKey(state)]);
}

/** The RPC serves another chain than the active network was configured for. */
export class ChainMismatchError extends Error {
  constructor(served: string, configured: string) {
    super(`This node runs chain ${served}, but the network is set to ${configured}. Nothing was signed.`);
    this.name = "ChainMismatchError";
  }
}

export function expectedChainId(value?: string): string {
  if (!value?.trim() || value !== value.trim()) {
    throw new Error("Edit this network and enter the expected chain ID before signing. Confirm it with the network operator.");
  }
  return value;
}

export function requireConfiguredChain(served: string, configured?: string): string {
  const expected = expectedChainId(configured);
  if (served !== expected) throw new ChainMismatchError(served, expected);
  return served;
}

function normalizeParsedHostname(hostname: string): string {
  const normalized = hostname.toLowerCase();
  return normalized.startsWith("[") && normalized.endsWith("]")
    ? normalized.slice(1, -1)
    : normalized;
}

export function isLoopbackHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const hostname = normalizeParsedHostname(url.hostname);
    return (
      url.protocol === "http:" &&
      (hostname === "localhost" ||
        hostname === "::1" ||
        /^127(?:\.\d{1,3}){3}$/.test(hostname))
    );
  } catch {
    return false;
  }
}

export function assertRpcTransportAllowed(
  rpcUrl: string,
  allowInsecureHttp: boolean | undefined
): void {
  let parsed: URL;
  try {
    parsed = new URL(rpcUrl);
  } catch {
    throw new TypeError("Enter the full address of a node, like http://127.0.0.1:26657.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new TypeError("The node address must start with http:// or https://.");
  }
  if (
    parsed.protocol === "http:" &&
    !allowInsecureHttp &&
    !isLoopbackHttpUrl(rpcUrl)
  ) {
    throw new Error(
      "This address starts with http://, so the connection is not encrypted. If you trust this node, turn on “Allow HTTP data transfers” in the settings of the network."
    );
  }
}

/**
 * The RPC client options of the active network: whether it allows plain
 * HTTP, and the chain it was configured for (signatures for any other chain
 * are refused).
 */
export function rpcOptionsForState(state: {
  activeNetworkId?: string;
  networkPresets: Array<{ id: string; allowInsecureHttp?: boolean; chainId?: string }>;
}): { allowInsecureHttp: boolean; expectedChainId: string | undefined } {
  const preset = state.networkPresets.find((entry) => entry.id === state.activeNetworkId);
  return {
    allowInsecureHttp: preset?.allowInsecureHttp === true,
    expectedChainId: preset?.chainId || undefined,
  };
}
