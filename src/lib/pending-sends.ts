import AsyncStorage from "@react-native-async-storage/async-storage";
import { OperationQueue } from "./operation-queue";

const PENDING_SENDS_KEY = "xian_pending_sends";

/** As in the browser wallet: twice as long as nodes keep a transaction waiting. */
export const PENDING_SEND_MS = 10 * 60_000;

/** A nonce that a signed transaction may still use up. */
export interface PendingSend {
  chainId: string;
  sender: string;
  nonce: string;
  txHash: string;
}

type StoredSend = PendingSend & { at: number };

const writes = new OperationQueue();
export class NonceStorageError extends Error {}

// A failed pre-broadcast hook proves the transaction never went out. If
// cleanup itself fails, drop only these holds on the next successful write.
const cancelled = new Set<string>();

/** What still holds its nonce. The clock of a phone can be set back, which must not hold it for longer. */
async function load(): Promise<StoredSend[]> {
  const now = Date.now();
  try {
    const sends: unknown = JSON.parse((await AsyncStorage.getItem(PENDING_SENDS_KEY)) ?? "[]");
    return Array.isArray(sends) ? sends.filter((send) => Math.abs(now - send?.at) < PENDING_SEND_MS) : [];
  } catch (error) {
    if (error instanceof SyntaxError) return [];
    throw error;
  }
}

const sameNonce = (one: PendingSend, other: PendingSend) =>
  one.chainId === other.chainId && one.sender === other.sender && one.nonce === other.nonce;

/**
 * Remembers a signed transaction before it leaves. False while another one with its
 * nonce may still arrive. Both could never run, but one would vanish without a word.
 */
export function holdNonce(send: PendingSend): Promise<boolean> {
  return writes.run(async () => {
    const sends = (await load()).filter(held => !cancelled.has(held.txHash));
    if (sends.some((held) => sameNonce(held, send))) return false;
    await AsyncStorage.setItem(PENDING_SENDS_KEY, JSON.stringify([...sends, { ...send, at: Date.now() }]));
    cancelled.clear();
    return true;
  }).catch(error => {
    throw new NonceStorageError(error instanceof Error ? error.message : "Cannot save the transaction nonce.");
  });
}

export function cancelUnsentNonce(txHash: string): Promise<void> {
  return releaseNonce(txHash).catch(() => { cancelled.add(txHash); });
}

export function releaseNonce(txHash: string): Promise<void> {
  return writes.run(async () => {
    const sends = await load();
    await AsyncStorage.setItem(PENDING_SENDS_KEY, JSON.stringify(sends.filter((send) => send.txHash !== txHash)));
  });
}
