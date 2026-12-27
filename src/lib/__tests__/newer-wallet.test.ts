import { beforeEach, expect, it, jest } from "@jest/globals";

// The real controller and storage, on a phone that is two maps.
const mockDisk = new Map<string, string>(), mockKeychain = new Map<string, string>();
jest.mock("@react-native-async-storage/async-storage", () => ({
  __esModule: true,
  default: {
    getItem: async (key: string) => mockDisk.get(key) ?? null,
    setItem: async (key: string, value: string) => void mockDisk.set(key, value),
    removeItem: async (key: string) => void mockDisk.delete(key)
  }
}));
jest.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => mockKeychain.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void mockKeychain.set(key, value),
  deleteItemAsync: async (key: string) => void mockKeychain.delete(key)
}));
jest.mock("@xian-tech/provider", () => ({}), { virtual: true });
jest.mock("@scure/bip39", () => ({}), { virtual: true });
jest.mock("@scure/bip39/wordlists/english.js", () => ({ wordlist: [] }), { virtual: true });
jest.mock("../crypto-polyfill", () => {
  const crypto = require("node:crypto");
  return {
    letScreenPaint: async () => undefined,
    pbkdf2DeriveKey: async (password: Uint8Array, salt: Uint8Array) => new Uint8Array(crypto.pbkdf2Sync(password, salt, 1, 32, "sha256")),
    aesGcmEncrypt: (key: Uint8Array, iv: Uint8Array, text: Uint8Array) => {
      const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
      return new Uint8Array(Buffer.concat([cipher.update(text), cipher.final(), cipher.getAuthTag()]));
    },
    aesGcmDecrypt: (key: Uint8Array, iv: Uint8Array, sealed: Uint8Array) => {
      const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(sealed.subarray(-16));
      return new Uint8Array(Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]));
    }
  };
});

import { NewerWalletDataError } from "../newer-wallet";
import { clearWalletState, loadWalletState, updateWalletState } from "../storage";
import { createWalletController } from "../wallet-controller";

const KEY = "xian_wallet_state", PASSWORD = "a long password";
const stored = () => JSON.parse(mockDisk.get(KEY)!);
const reopened = createWalletController; // A new controller knows nothing of the last one.

beforeEach(async () => {
  mockDisk.clear();
  mockKeychain.clear();
  await createWalletController().createWallet({ password: PASSWORD, privateKey: "11".repeat(32) });
});

it.each([
  ["the wallet", (wallet: Record<string, unknown>, version: number) => ({ ...wallet, version, keys: { keep: "me" } })],
  ["its encryption", (wallet: Record<string, any>, version: number) => ({ ...wallet, walletEncryption: { ...wallet.walletEncryption, version } })]
])("leaves a wallet alone when a newer version of the app changed the format of %s", async (_part, save) => {
  const known = mockDisk.get(KEY)!;
  mockDisk.set(KEY, JSON.stringify(save(stored(), 2)));
  const before = mockDisk.get(KEY);

  const controller = reopened();
  for (const use of [
    loadWalletState,
    clearWalletState,
    () => updateWalletState((state) => ({ ...state, connectedOrigins: [] })),
    () => controller.createWallet({ password: "another password", privateKey: "22".repeat(32) }),
    () => controller.unlock(PASSWORD),
    () => controller.removeWallet()
  ]) {
    await expect(use()).rejects.toThrow(NewerWalletDataError);
  }
  expect(mockDisk.get(KEY)).toBe(before);

  mockDisk.set(KEY, JSON.stringify(save(JSON.parse(known), 1)));
  await reopened().unlock(PASSWORD);
  expect((await loadWalletState())!.publicKey).toBe(JSON.parse(known).publicKey);
});
