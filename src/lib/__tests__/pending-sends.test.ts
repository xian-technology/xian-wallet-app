import { beforeEach, expect, it } from "@jest/globals";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { holdNonce, releaseNonce } from "../pending-sends";

const send = { chainId: "xian-1", sender: "alice", nonce: "7", txHash: "A" };
beforeEach(() => AsyncStorage.clear());

it.each([{ chainId: "xian-2" }, { sender: "bob" }, { nonce: "8" }])("keeps %p apart from other transactions", async (other) => {
  await expect(holdNonce(send)).resolves.toBe(true);
  await expect(holdNonce({ ...send, ...other, txHash: "B" })).resolves.toBe(true);
  await expect(holdNonce({ ...send, txHash: "C" })).resolves.toBe(false);
  await releaseNonce("B");
  await expect(holdNonce({ ...send, txHash: "C" })).resolves.toBe(false);
  await expect(holdNonce({ ...send, ...other, txHash: "C" })).resolves.toBe(true);
});

it.each(["{broken", '{"some":"thing"}', "[null, 1]"])("starts over when what is stored is no list of transactions: %s", async (stored) => {
  await AsyncStorage.setItem("xian_pending_sends", stored);
  await expect(holdNonce(send)).resolves.toBe(true);
  await expect(holdNonce(send)).resolves.toBe(false);
});
