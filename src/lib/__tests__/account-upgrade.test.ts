import { mnemonicToSeedSync } from "@scure/bip39";
import { XianClient, createAccountMaster, oldPhraseKeys, prepareTransaction, publicKeyFromPrivateKey, type XianSignedTransaction } from "@xian-tech/client";

import type { StoredUnlockedSession, StoredWalletState } from "../storage";
import type { WalletBackup } from "../wallet-backup";
import { createWalletController, loadUnlockedWalletMaterial, reasonForNewKeys, signWalletTransaction } from "../wallet-controller";

const mockDevice: { state: StoredWalletState | null; session: StoredUnlockedSession | null } = { state: null, session: null };
jest.mock("../storage", () => {
  const store = {
    loadState: async () => structuredClone(mockDevice.state),
    saveState: async (state: StoredWalletState) => { mockDevice.state = structuredClone(state); },
    replaceState: async (state: StoredWalletState) => { mockDevice.state = structuredClone(state); },
    clearState: async () => { mockDevice.state = null; },
    loadUnlockedSession: async () => mockDevice.session,
    saveUnlockedSession: async (session: StoredUnlockedSession) => { mockDevice.session = session; },
    clearUnlockedSession: async () => { mockDevice.session = null; },
    clearBiometricSessionKey: async () => undefined
  };
  return {
    createMobileStore: () => store,
    updateWalletState: async (update: (state: StoredWalletState) => StoredWalletState) => (mockDevice.state = structuredClone(update(mockDevice.state!)))
  };
});
jest.mock("../preferences", () => ({ loadPreferences: async () => ({ autoLockMinutes: null }) }));
// The phone's own crypto takes seconds in Node.
jest.mock("../crypto-polyfill", () => {
  const { createCipheriv, createDecipheriv, createHash, pbkdf2Sync } = require("node:crypto") as typeof import("node:crypto");
  return {
    letScreenPaint: async () => undefined,
    sha256Digest: (data: Uint8Array) => new Uint8Array(createHash("sha256").update(data).digest()),
    pbkdf2DeriveKey: async (password: Uint8Array, salt: Uint8Array, rounds: number) => new Uint8Array(pbkdf2Sync(password, salt, rounds, 32, "sha256")),
    aesGcmEncrypt(key: Uint8Array, iv: Uint8Array, text: Uint8Array) {
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      return new Uint8Array(Buffer.concat([cipher.update(text), cipher.final(), cipher.getAuthTag()]));
    },
    aesGcmDecrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array) {
      const cipher = createDecipheriv("aes-256-gcm", key, iv);
      cipher.setAuthTag(data.slice(-16));
      return new Uint8Array(Buffer.concat([cipher.update(data.slice(0, -16)), cipher.final()]));
    }
  };
});

const KEY = "11".repeat(32), ADDRESS = publicKeyFromPrivateKey(KEY);
const PHRASE = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const PASSWORD = "wallet-password", FILE_PASSWORD = "password of the file";
const phraseKey = (account: number, scheme: number) => oldPhraseKeys(mnemonicToSeedSync(PHRASE), account)[scheme]!;

/** A strict network with a list of old addresses. */
class Network {
  policy: unknown = { version: 2, transition_chi: 4096, enrollment_open: true };
  listed = new Set([ADDRESS]);
  records = new Map<string, unknown>();
  receipts = new Map<string, { success: boolean; message?: unknown }>();
  sent: XianSignedTransaction[] = [];
  answer: () => object = () => ({ submitted: true, admission: "accepted", finalized: false });
  asked: string[] = [];

  constructor() {
    mockDevice.state = mockDevice.session = null;
    const { prototype } = XianClient;
    jest.spyOn(prototype, "getChainId").mockImplementation(async () => "strict-test");
    jest.spyOn(prototype, "getNonce").mockImplementation(async () => 0);
    jest.spyOn(prototype, "getState").mockImplementation(async (contract, variable, [key = ""] = []) => {
      this.asked.push(`${contract}.${variable}`);
      switch (`${contract}.${variable}`) {
        case "_accounts.policy": return this.policy;
        case "_accounts.legacy": return this.listed.has(key) ? true : null;
        case "_accounts.records": return this.records.get(key) ?? null;
        case "currency.balances": return { __fixed__: "100" };
        case "chi_cost.S": return 500;
        default: return null;
      }
    });
    jest.spyOn(prototype, "getTx").mockImplementation(async (hash) => {
      const receipt = this.receipts.get(hash);
      if (!receipt) throw new Error("not found");
      return receipt as never;
    });
    jest.spyOn(prototype, "broadcastTx").mockImplementation(async (tx) => {
      this.sent.push(tx as XianSignedTransaction);
      return this.answer() as never;
    });
  }
  commit(tx = this.sent.at(-1)!): void { this.records.set(tx.payload.sender, structuredClone(tx.payload.kwargs.record)); }
}

/** The app as after a restart: nothing but the device's storage is left. */
const app = () => createWalletController();
async function imported(input: { privateKey?: string; mnemonic?: string } = { privateKey: KEY }): Promise<Network> {
  const network = new Network();
  await app().createWallet({ password: PASSWORD, ...input });
  return network;
}
async function saveBackup(): Promise<WalletBackup> {
  const file = await app().saveUpgradeBackup(FILE_PASSWORD);
  expect(await app().confirmUpgradeBackup(file, FILE_PASSWORD)).toMatchObject({ state: "open", keys: "saved" });
  return file;
}
async function pay() {
  const { privateKey, state } = (await loadUnlockedWalletMaterial())!;
  return signWalletTransaction(new XianClient({ rpcUrl: state.rpcUrl }), privateKey, {
    payload: { sender: state.publicKey, chain_id: "strict-test", contract: "currency", function: "transfer", kwargs: { to: "x", amount: 1 }, nonce: 0, chi_supplied: 100 }
  });
}

afterEach(() => jest.restoreAllMocks());

describe("the way of an old account to its new keys on the phone", () => {
  it("protects an imported account, which then pays with its new keys, also after a lock and on another phone", async () => {
    const network = await imported({ privateKey: `0x${KEY.toUpperCase()}${ADDRESS}` });
    expect(await app().getUpgrade()).toEqual({ publicKey: ADDRESS, others: [], state: "open", cost: "8.192", balance: "100", missing: null, left: "91.808", keys: "none" });
    await expect(pay()).rejects.toThrow(/needs new keys before it can send/);
    expect(await reasonForNewKeys()).toMatch(/needs new keys before it can send/);
    await expect(app().sendUpgrade("8.192")).rejects.toMatchObject({ code: "backup_missing" });
    const file = await saveBackup();
    expect(network.sent).toEqual([]);
    expect(await app().sendUpgrade("8.192")).toMatchObject({ state: "sent" });
    network.commit();
    expect(await app().getUpgrade()).toMatchObject({ state: "done" });
    const wallet = app();
    await wallet.lock();
    await wallet.unlock(PASSWORD);
    expect((await pay()).metadata.tx_format).toBe("xian_account_v2");
    expect(await reasonForNewKeys()).toBeNull();

    mockDevice.state = mockDevice.session = null;
    await app().importWalletBackup(file, FILE_PASSWORD);
    expect(await app().getUpgrade()).toMatchObject({ publicKey: ADDRESS, state: "done" });
    expect((await pay()).metadata.tx_format).toBe("xian_account_v2");
  }, 60_000);

  it("keeps one set of keys through any number of files, restarts and refusals", async () => {
    const network = await imported();
    const first = await app().saveUpgradeBackup(FILE_PASSWORD);
    await app().saveUpgradeBackup("another password");
    await expect(app().confirmUpgradeBackup(first, "not the password")).rejects.toThrow("That password is not right.");
    await app().confirmUpgradeBackup(first, FILE_PASSWORD);
    network.answer = () => { throw new Error("connection lost"); };
    expect(await app().sendUpgrade("8.192")).toMatchObject({ state: "sent" });
    network.answer = () => ({ submitted: true, admission: "accepted" });
    expect(await app().getUpgrade()).toMatchObject({ state: "sent" });
    expect(network.sent).toHaveLength(2);
    expect(network.sent[1]).toEqual(network.sent[0]);
    // A block took it and it failed: the holder is told and decides again.
    network.receipts.set(prepareTransaction(network.sent[0]!).txHash, { success: false, message: "out of chi" });
    expect(await app().getUpgrade()).toMatchObject({ state: "open", keys: "saved", error: expect.stringContaining("out of chi") });
    expect(network.sent).toHaveLength(2);
  }, 60_000);

  it("finds the listed accounts of a phrase once, shows the first and keeps the session open", async () => {
    const network = new Network();
    const [june, python] = [phraseKey(0, 1), phraseKey(3, 3)];
    network.listed = new Set([june, python].map(publicKeyFromPrivateKey));
    const wallet = app();
    await wallet.createWallet({ password: PASSWORD, mnemonic: PHRASE });
    expect(await wallet.getUpgrade()).toMatchObject({ publicKey: publicKeyFromPrivateKey(june), state: "open", others: ["Account 3"] });
    expect(await loadUnlockedWalletMaterial()).toMatchObject({ privateKey: june, state: { activeAccountIndex: 1 } });
    network.asked = [];
    await wallet.removeAccount(2);
    expect((await app().getUpgrade()).others).toEqual([]);
    expect(network.asked.filter((read) => read === "_accounts.legacy").length).toBeLessThan(5);
  }, 60_000);

  it("stays on the account in use if that one is listed, and searches only where new keys are asked for", async () => {
    const network = new Network(), { policy } = network;
    network.listed = new Set([phraseKey(0, 0), phraseKey(1, 0)].map(publicKeyFromPrivateKey));
    network.policy = null;
    await app().createWallet({ password: PASSWORD, mnemonic: PHRASE });
    await app().addAccount();
    expect(await app().getUpgrade()).toEqual({ publicKey: publicKeyFromPrivateKey(phraseKey(1, 0)), others: [], state: "none" });
    expect(network.asked).not.toContain("_accounts.legacy");
    network.policy = policy;
    expect(await app().getUpgrade()).toMatchObject({ publicKey: publicKeyFromPrivateKey(phraseKey(1, 0)), others: ["Account 1"] });
  }, 60_000);

  it.each([
    ["listed", true, () => {}],
    ["not listed", false, (network: Network) => { network.listed.clear(); }],
    ["too late", false, (network: Network) => { network.policy = { version: 2, transition_chi: 4096, enrollment_open: false }; }],
    ["protected elsewhere", false, (network: Network) => { network.records.set(ADDRESS, createAccountMaster("strict-test", ADDRESS, 0, "77".repeat(32), 2).record); }]
  ])("lets an account receive only where the money is not lost: %s", async (_what, allowed, change) => {
    change(await imported());
    const receive = app().accountSecurity({ action: "receive" });
    if (allowed) expect(await receive).toBe(ADDRESS);
    else await expect(receive).rejects.toThrow(/Don't send anything here|only that person/);
  });

  it("changes nothing on a network without the list, and says other errors as they are", async () => {
    const network = await imported();
    network.policy = null;
    expect((await pay()).metadata).toEqual({ signature: expect.any(String) });
    expect(await reasonForNewKeys()).toBeNull();
    network.policy = { version: 1, enrollment_open: true, transition_chi: 1000 };
    network.records.set(ADDRESS, createAccountMaster("strict-test", ADDRESS, 0, "77".repeat(32), 1).record);
    await expect(pay()).rejects.toThrow(/hybrid keys unavailable/);
  });

  it("does not make a second set of keys on the page for account keys", async () => {
    await imported();
    await expect(app().accountSecurity({ action: "begin", operation: "enroll" })).rejects.toThrow(/Protect your account/);
    expect(await app().accountSecurity({ action: "begin", operation: "create" })).toMatchObject({ ready: false });
  }, 30_000);

  it("does nothing for a locked wallet or with a short password", async () => {
    await imported();
    await expect(app().saveUpgradeBackup("short")).rejects.toThrow(/12 characters/);
    await app().lock();
    await expect(app().getUpgrade()).rejects.toThrow(/locked/);
    expect(await reasonForNewKeys()).toBeNull();
  });

  it("changes the keys from the saved file later, and recovers the account with it on an empty phone", async () => {
    const network = await imported();
    const file = JSON.stringify(await saveBackup(), null, 2);
    await app().sendUpgrade("8.192");
    network.commit();
    await app().getUpgrade();

    /** Four steps of Settings, Hybrid account keys. */
    const newKeys = async (operation: "rotate" | "recover", sender?: string) => {
      const phone = app();
      await expect(phone.accountSecurity({ action: "begin", operation, sender, file, password: "not the password" })).rejects.toThrow("That password is not right.");
      expect(await phone.accountSecurity({ action: "begin", operation, sender, file, password: FILE_PASSWORD })).toEqual({ sender: ADDRESS, ready: false });
      const master = await phone.accountSecurity({ action: "export", password: FILE_PASSWORD }) as string;
      await phone.accountSecurity({ action: "verify", password: FILE_PASSWORD, file: master });
      await phone.accountSecurity({ action: "submit" });
    };
    const upgraded = structuredClone(network.records);
    await newKeys("rotate");
    expect(network.sent.at(-1)!.payload).toMatchObject({ sender: ADDRESS, function: "rotate" });
    network.commit();
    expect(await app().accountSecurity({ action: "status" })).toMatchObject({ status: "active" });
    await expect(app().accountSecurity({ action: "begin", operation: "rotate", file, password: FILE_PASSWORD })).rejects.toThrow(/not the current keys/);

    const empty = new Network();
    empty.records = new Map(upgraded);
    await app().createWallet({ password: PASSWORD });
    await expect(app().accountSecurity({ action: "begin", operation: "rotate", file, password: FILE_PASSWORD })).rejects.toThrow("backup belongs to another account");
    await newKeys("recover");
    expect(empty.sent.at(-1)!.payload).toMatchObject({ sender: ADDRESS, function: "recover" });
    empty.commit();
    await app().accountSecurity({ action: "activate", sender: ADDRESS });
    expect((await pay()).metadata.tx_format).toBe("xian_account_v2");
    expect(mockDevice.state!.publicKey).toBe(ADDRESS);

    empty.records = upgraded;
    await app().accountSecurity({ action: "restore", file, password: FILE_PASSWORD });
    expect((await pay()).metadata.tx_format).toBe("xian_account_v2");
  }, 60_000);
});
