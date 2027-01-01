import AsyncStorage from "@react-native-async-storage/async-storage";
import { OperationQueue } from "./operation-queue";

const KEY = "xian_sent_for_sites";
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const writes = new OperationQueue();

type Status = "prepared" | "submitted" | "rejected";
export type SitePayment = { txHash: string; status: Status };
type Entry = [request: string, txHash: string, status: Status, retainUntil: number];

function validateHash(hash: unknown): asserts hash is string {
  if (typeof hash !== "string" || !/^[a-f0-9]{64}$/i.test(hash)) throw new Error("Invalid payment hash");
}

function parseEntry(value: unknown): Entry {
  if (!Array.isArray(value) || typeof value[0] !== "string" || !value[0]) throw new Error("Invalid site request");
  const [request, hash, status, until] = value;
  validateHash(hash);
  // Older versions saved pairs before broadcast. A pair alone proves no admission.
  if (value.length === 2) return [request, hash, "prepared", Date.now() + SESSION_MS];
  if (value.length !== 4 || !Number.isSafeInteger(until) || until <= 0 ||
    !["prepared", "submitted", "rejected"].includes(status)) throw new Error("Invalid payment status");
  return [request, hash, status, until];
}

async function records(): Promise<Entry[]> {
  const raw = await AsyncStorage.getItem(KEY);
  if (raw === null) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error("Invalid site payment history");
  return parsed.map(parseEntry).filter(entry => entry[3] > Date.now());
}

/** Read the persisted copy even if the request was seen during this session. */
export function loadSentForSite(request: string): Promise<SitePayment | undefined> {
  return writes.run(async () => {
    const saved = (await records()).find(([key]) => key === request);
    return saved && { txHash: saved[1], status: saved[2] };
  });
}

/** Reserve a request once. Only its original transaction can record a terminal outcome. */
export function saveSentForSite(
  request: string, txHash: string, status: Status = "prepared", expirySeconds?: number
): Promise<void> {
  return writes.run(async () => {
    validateHash(txHash);
    const entries = await records();
    const previous = entries.find(([key]) => key === request);
    if (status === "prepared") {
      if (previous) throw new Error("This site request already has a payment");
      const until = Math.max(Date.now() + SESSION_MS, (expirySeconds ?? 0) * 1000);
      entries.unshift(parseEntry([request, txHash, status, until]));
    } else {
      if (!previous || previous[1] !== txHash || previous[2] !== "prepared") {
        throw new Error("The prepared payment changed");
      }
      previous[2] = status;
    }
    const value = JSON.stringify(entries);
    await AsyncStorage.setItem(KEY, value);
    if (await AsyncStorage.getItem(KEY) !== value) throw new Error("Payment history was not saved");
  });
}
