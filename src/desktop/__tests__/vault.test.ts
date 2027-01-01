import { invoke } from "@tauri-apps/api/core";
import { getBiometricStatus } from "../../lib/biometrics.web";
import { loadUnlockedSession, loadWalletState } from "../../lib/storage";
import { createWalletController, loadUnlockedWalletMaterial } from "../../lib/wallet-controller";
import * as session from "../secure-store";
import storage from "../storage";

jest.mock("@tauri-apps/api/core", () => ({ invoke: jest.fn() }), { virtual: true });
jest.mock("@react-native-async-storage/async-storage", () => require("../storage"));
jest.mock("expo-secure-store", () => require("../secure-store"));
jest.mock("../../lib/crypto-polyfill");
jest.mock("@xian-tech/provider", () => ({}), { virtual: true });
jest.mock("@scure/bip39", () => ({}), { virtual: true });
jest.mock("@scure/bip39/wordlists/english.js", () => ({ wordlist: [] }), { virtual: true });

const password = "desktop test password";
const key = "11".repeat(32);
const unlocked = "xian_unlocked_session";
const disk = new Map<string, string>();
const command = jest.mocked(invoke);

beforeEach(async () => {
  await session.deleteItemAsync(unlocked);
  disk.clear();
  command.mockReset().mockImplementation(async (op, args) => {
    const { key, value } = args as { key: string, value: string };
    if (op === "vault_read") return disk.get(key) ?? null;
    if (op === "vault_remove") return void disk.delete(key);
    if (op === "vault_write") return void disk.set(key, value);
    throw Error("Unexpected native command");
  });
});

it("persists the encrypted wallet but never sends session material to disk", async () => {
  const wallet = createWalletController();
  await wallet.createWallet({ password, privateKey: key });
  const sessionKey = (await loadUnlockedSession())!.sessionKey;
  expect([...disk.keys()]).toEqual(["xian_wallet_state"]);
  const calls = JSON.stringify(command.mock.calls);
  for (const secret of [key, password, sessionKey]) expect(calls).not.toContain(secret);
  expect((await loadWalletState())?.accounts?.[0]?.publicKey).toBe(wallet.getPublicKey(key));
  await wallet.lock();
  expect(await loadUnlockedWalletMaterial()).toBeNull();
  await expect(wallet.unlock("incorrect password")).rejects.toThrow();
  expect(await loadUnlockedSession()).toBeNull();
  await wallet.unlock(password);
  expect(await loadUnlockedSession()).not.toBeNull();
  await wallet.removeWallet();
  expect(await loadWalletState()).toBeNull();
  expect(await loadUnlockedSession()).toBeNull();
});

it("forgets an expired session when it is next checked", async () => {
  const expiresAt = Date.now() - 1;
  await session.setItemAsync(unlocked, JSON.stringify({ version: 2, sessionKey: "test", expiresAt }));
  expect(await loadUnlockedSession()).toBeNull();
  expect(await session.getItemAsync(unlocked)).toBeNull();
});

it("does not offer or emulate biometric authentication on desktop", async () => {
  expect(await getBiometricStatus()).toMatchObject({ available: false, enrolled: false });
  await expect(session.setItemAsync("xian_biometric_session_key", "secret")).rejects.toThrow();
  expect(await session.getItemAsync("xian_biometric_session_key")).toBeNull();
  expect(command).not.toHaveBeenCalled();
});

it.each(["getItem", "setItem"] as const)("keeps a failed site payment %s local to the journal", async method => {
  await jest.isolateModulesAsync(async () => {
    const unlockedSession = require("../secure-store") as typeof session;
    const records = (require("../storage") as typeof import("../storage")).default;
    const bridge = require("@tauri-apps/api/core") as typeof import("@tauri-apps/api/core");
    await unlockedSession.setItemAsync(unlocked, "live");
    jest.mocked(bridge.invoke).mockRejectedValueOnce("site journal unavailable");
    await expect(records[method]("xian_sent_for_sites", "[]")).rejects.toThrow("Cannot access");
    expect(await unlockedSession.getItemAsync(unlocked)).toBe("live");
    jest.mocked(bridge.invoke).mockResolvedValueOnce("wallet").mockResolvedValueOnce("[]");
    await expect(records.getItem("xian_wallet_state")).resolves.toBe("wallet");
    await expect(records.getItem("xian_sent_for_sites")).resolves.toBe("[]");
  });
});

it.each(["wallet", "journal removal"])("revokes the live session and any pending unlock on a native storage error (%s)", async target => {
  await jest.isolateModulesAsync(async () => {
    const locked = require("../secure-store") as typeof session;
    const records = (require("../storage") as typeof import("../storage")).default;
    const bridge = require("@tauri-apps/api/core") as typeof import("@tauri-apps/api/core");
    jest.mocked(bridge.invoke).mockRejectedValueOnce("invalid wallet data");
    await locked.setItemAsync(unlocked, "live");
    const action = target === "wallet" ? records.getItem("xian_wallet_state") : records.removeItem("xian_sent_for_sites");
    await expect(action).rejects.toThrow("Cannot access");
    expect(await locked.getItemAsync(unlocked)).toBeNull();
    await locked.deleteItemAsync(unlocked);
    await expect(locked.setItemAsync(unlocked, "late")).rejects.toThrow();
    await expect(records.removeItem("xian_wallet_state")).rejects.toThrow();
    expect(bridge.invoke).toHaveBeenCalledTimes(1);
  });
});

it("prevents unauthorized biometric reads without clearing a live password session", async () => {
  await session.setItemAsync(unlocked, "password-session");
  await session.deleteItemAsync("xian_biometric_session_key");
  expect(await session.getItemAsync("xian_biometric_session_key")).toBeNull();
  expect(await session.getItemAsync(unlocked)).toBe("password-session");
  await jest.isolateModulesAsync(async () => {
    const rebooted = require("../secure-store") as typeof session;
    expect(await rebooted.getItemAsync(unlocked)).toBeNull();
  });
});

it("leaves newer wallet formats for the update screen", async () => {
  disk.set("xian_wallet_state", JSON.stringify({ version: 2 }));
  await expect(createWalletController().removeWallet()).rejects.toThrow("newer version");
  expect(disk.get("xian_wallet_state")).toEqual('{"version":2}');
});
