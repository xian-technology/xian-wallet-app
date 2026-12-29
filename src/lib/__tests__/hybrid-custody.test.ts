import { beforeEach, describe, expect, it, jest } from "@jest/globals";

import type {
  StoredBiometricSessionKey,
  StoredUnlockedSession,
  StoredWalletState
} from "../storage";

const VALID_PRIVATE_KEY = "11".repeat(32);
const VALID_MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const SHIELDED_STATE_SNAPSHOT = JSON.stringify({
  asset_id: "con_private",
  owner_secret: "0x" + "22".repeat(32),
  viewing_private_key: "33".repeat(32),
  notes: [],
  commitments: [],
  last_scanned_index: 0
});

let mockStoredState: StoredWalletState | null = null;
let mockStoredSession: StoredUnlockedSession | null = null;
let mockStoredBiometricSession: StoredBiometricSessionKey | null = null;

jest.mock("../storage", () => {
  // As the real storage does: what is stored always has the address in use on the active network.
  const { withShownAddress: inUse } = jest.requireActual<typeof import("@xian-tech/client")>("@xian-tech/client");
  const mockStore = {
    loadState: jest.fn(async () => mockStoredState),
    replaceState: jest.fn(async (state: StoredWalletState) => { mockStoredState = inUse(state); }),
    clearState: jest.fn(async () => {
      mockStoredState = null;
    }),
    loadUnlockedSession: jest.fn(async () => mockStoredSession),
    saveUnlockedSession: jest.fn(async (session: StoredUnlockedSession) => {
      mockStoredSession = session;
    }),
    clearUnlockedSession: jest.fn(async () => {
      mockStoredSession = null;
    }),
    isBiometricUnlockEnabled: jest.fn(async () => mockStoredBiometricSession != null),
    loadBiometricSessionKey: jest.fn(async () => mockStoredBiometricSession),
    saveBiometricSessionKey: jest.fn(async (session: StoredBiometricSessionKey) => {
      mockStoredBiometricSession = session;
    }),
    clearBiometricSessionKey: jest.fn(async () => {
      mockStoredBiometricSession = null;
    })
  };

  return {
    __esModule: true,
    createMobileStore: jest.fn(() => mockStore),
    updateWalletState: async (update: (state: StoredWalletState) => StoredWalletState) => (mockStoredState = inUse(update(mockStoredState!))),
    __mockStore: mockStore
  };
});

jest.mock("@scure/bip39", () => ({
  generateMnemonic: jest.fn(
    () =>
      "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
  ),
  mnemonicToSeed: jest.fn(
    async (mnemonic: string) =>
      new Uint8Array(
        require("node:crypto").pbkdf2Sync(
          Buffer.from(mnemonic, "utf8"),
          Buffer.from("mnemonic", "utf8"),
          2048,
          64,
          "sha512"
        )
      )
  ),
  validateMnemonic: jest.fn(
    (mnemonic: string) =>
      mnemonic ===
      "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
  )
}));

jest.mock(
  "@scure/bip39/wordlists/english.js",
  () => ({
    wordlist: []
  })
);

jest.mock("../crypto-polyfill", () => ({
  letScreenPaint: async () => undefined,
  sha256Digest: (data: Uint8Array) =>
    new Uint8Array(require("node:crypto").createHash("sha256").update(Buffer.from(data)).digest()),
  pbkdf2DeriveKey: async (password: Uint8Array, salt: Uint8Array, iterations: number) =>
    new Uint8Array(
      require("node:crypto").pbkdf2Sync(
        Buffer.from(password),
        Buffer.from(salt),
        iterations,
        32,
        "sha256"
      )
    ),
  aesGcmEncrypt: (key: Uint8Array, iv: Uint8Array, plaintext: Uint8Array) => {
    const { createCipheriv } = require("node:crypto");
    const cipher = createCipheriv("aes-256-gcm", Buffer.from(key), Buffer.from(iv));
    const encrypted = Buffer.concat([cipher.update(Buffer.from(plaintext)), cipher.final()]);
    const tag = cipher.getAuthTag();
    return new Uint8Array(Buffer.concat([encrypted, tag]));
  },
  aesGcmDecrypt: (key: Uint8Array, iv: Uint8Array, ciphertext: Uint8Array) => {
    const { createDecipheriv } = require("node:crypto");
    const payload = Buffer.from(ciphertext);
    const encrypted = payload.subarray(0, payload.length - 16);
    const tag = payload.subarray(payload.length - 16);
    const decipher = createDecipheriv("aes-256-gcm", Buffer.from(key), Buffer.from(iv));
    decipher.setAuthTag(tag);
    return new Uint8Array(Buffer.concat([decipher.update(encrypted), decipher.final()]));
  }
}));

jest.mock("@xian-tech/client", () => {
  const sdk = jest.requireActual<typeof import("@xian-tech/client")>("@xian-tech/client");
  return { ...sdk, parseAccountVault: jest.fn(sdk.parseAccountVault) };
});

import { XianClient, accountBackupFromMaster, createAccountMaster, encryptAccountBackup, exportAccountMaster, importAccountMaster, parseAccountVault, verifyAccountAuthorization } from "@xian-tech/client";
import {
  createWalletController,
  loadUnlockedWalletMaterial,
  signWalletTransaction
} from "../wallet-controller";

describe("mobile hybrid custody with real SDK cryptography", () => {
  it("answers a second look at the receive address while the first still waits for the node", async () => {
    mockStoredState = null;
    mockStoredSession = null;
    jest.spyOn(XianClient.prototype, "getState").mockResolvedValue(null);
    const chain = jest.spyOn(XianClient.prototype, "getChainId").mockResolvedValue("local-test");
    const controller = createWalletController();
    await controller.createWallet({ password: "wallet-password", privateKey: VALID_PRIVATE_KEY });
    await controller.meetNetwork();
    const { publicKey } = mockStoredState!;
    let nodeIsBack = (_chainId: string) => {};
    const nodeIsAsked = new Promise<void>((asked) => {
      chain.mockImplementationOnce(() => new Promise((resolve) => { nodeIsBack = resolve; asked(); }));
    });
    const first = controller.receiveAddress();
    const second = controller.receiveAddress().catch((error: Error) => error.message);
    await nodeIsAsked;
    nodeIsBack("local-test");
    await expect(Promise.all([first, second])).resolves.toEqual([publicKey, publicKey]);
  });

  it("holds the keys of many hybrid accounts", async () => {
    mockStoredState = null;
    mockStoredSession = null;
    let record: unknown = null;
    jest.spyOn(XianClient.prototype, "getChainId").mockResolvedValue("local-test");
    jest.spyOn(XianClient.prototype, "getState").mockImplementation(async (_, variable) =>
      variable === "policy" ? { version: 1, enrollment_open: true, transition_chi: 1000 } : record);
    const controller = createWalletController();
    await controller.createWallet({ password: "wallet-password", privateKey: VALID_PRIVATE_KEY });
    await controller.meetNetwork();
    const password = "encrypted-master-test", senders: string[] = [];
    for (let i = 0; i < 17; i++) {
      const master = createAccountMaster("local-test");
      record = master.record;
      senders.push(accountBackupFromMaster(master, "active").sender);
      await controller.openAccountFile(await encryptAccountBackup(accountBackupFromMaster(master, "active"), password), password);
    }
    expect(mockStoredState!.accounts!.slice(1).map((account) => account.publicKey)).toEqual(senders);
  }, 60_000);

  it("opens an account from its file, changes its keys, keeps it through a backup, and does nothing once locked", async () => {
    mockStoredState = null;
    mockStoredSession = null;
    const password = "encrypted-master-test", first = createAccountMaster("local-test", undefined, 0, "77".repeat(32), 2, 2);
    const { sender } = accountBackupFromMaster(first, "active");
    let record: unknown = first.record;
    jest.spyOn(XianClient.prototype, "getChainId").mockResolvedValue("local-test");
    const nonce = jest.spyOn(XianClient.prototype, "getNonce").mockResolvedValue(0);
    jest.spyOn(XianClient.prototype, "getState").mockImplementation(async (contract, variable, keys) => {
      if (variable === "policy") return { version: 2, transition_chi: 1000 };
      if (contract === "_accounts") return keys?.[0] === sender ? record : null;
      return variable === "balances" ? { __fixed__: "100" } : variable === "S" ? 500 : null;
    });
    const broadcast = jest.spyOn(XianClient.prototype, "broadcastTx").mockImplementation(async (tx) => {
      expect(mockStoredState!.encryptedAccountVault).toBeTruthy();
      record = tx.payload.kwargs.record;
      return {
        submitted: true, admission: "accepted", finalized: false, mode: "checktx", nonce: tx.payload.nonce,
        chiSupplied: tx.payload.chi_supplied, response: {}
      };
    });
    const oldFile = await exportAccountMaster(first, password);
    const wallet = createWalletController();
    await wallet.createWallet({ password: "wallet-password", privateKey: "44".repeat(32) });
    await wallet.meetNetwork();
    await wallet.enableBiometricUnlock();
    await expect(wallet.openAccountFile(JSON.stringify(first), password)).rejects.toThrow();
    expect(await wallet.openAccountFile(oldFile, password)).toEqual({ publicKey: sender });
    expect(mockStoredState!.publicKey).toBe(sender);
    // Its key opens every account of the wallet, the new one too.
    await wallet.lock();
    await wallet.unlockWithBiometrics();
    expect(await wallet.isUnlocked()).toBe(true);

    const cost = "2";
    expect(await wallet.getKeyChange()).toMatchObject({ state: "from_file", again: { cost, keys: "none" } });
    const newFile = await wallet.saveKeyChangeBackup(password);
    expect(await wallet.confirmKeyChange(newFile, password)).toMatchObject({ again: { keys: "saved" } });
    await expect(wallet.sendKeyChange(cost)).rejects.toMatchObject({ code: "old_file_missing" });
    // Only the part that signs is not enough: whoever has just that can't take the account over.
    const activeOnly = await encryptAccountBackup(accountBackupFromMaster(first, "active"), password);
    await expect(wallet.sendKeyChange(cost, { file: activeOnly, password })).rejects.toThrow(/role/);

    let release!: () => void, entered!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const waiting = new Promise<void>(resolve => { entered = resolve; });
    nonce.mockImplementationOnce(async () => { entered(); await gate; return 3; });
    const rejected = expect(wallet.sendKeyChange(cost, { file: oldFile, password })).rejects.toThrow(/locked|changed/);
    await waiting;
    await wallet.lock();
    release();
    await rejected;
    expect(broadcast).not.toHaveBeenCalled();
    await wallet.unlock("wallet-password");
    await wallet.sendKeyChange(cost, { file: oldFile, password });
    const { payload, metadata } = broadcast.mock.calls.at(-1)![0];
    expect(verifyAccountAuthorization(first.record.recovery, first.record.epoch, payload, metadata.auth!.signature, "authority")).toBe(true);
    expect(await wallet.getKeyChange()).toMatchObject({ state: "from_file", again: { keys: "none" } });
    expect((await importAccountMaster(newFile, password)).sender).toBe(sender);

    const full = await wallet.exportWallet("full-backup-password");
    expect(full.version).toBe(3);
    const restored = createWalletController();
    await restored.importWalletBackup(full, "full-backup-password");
    await restored.meetNetwork();
    await restored.lock();
    await restored.unlock("full-backup-password");
    const material = (await loadUnlockedWalletMaterial())!;
    expect(material.state.publicKey).toBe(sender);
    const tx = await signWalletTransaction(new XianClient({ rpcUrl: "http://127.0.0.1:26657" }), material.privateKey, {
      payload: {
        sender, chain_id: "local-test", contract: "currency", function: "transfer",
        kwargs: { to: "aa".repeat(32), amount: 1 }, nonce: 2, chi_supplied: 10000
      }
    });
    expect(tx.metadata.tx_format).toBe("xian_account_v2");
    expect(tx.payload.sender).toBe(sender);
    // An expired session must not export the vault using leftover in-memory keys.
    mockStoredSession!.expiresAt = Date.now() - 1;
    await expect(restored.exportWallet("new-export-password")).rejects.toThrow(/locked/);
    expect(await loadUnlockedWalletMaterial()).toBeNull();
    jest.restoreAllMocks();
  }, 60000);

  it("gives out no file with keys if the wallet was locked while it was made", async () => {
    mockStoredState = null;
    mockStoredSession = null;
    const master = createAccountMaster("local-test", undefined, 0, "77".repeat(32), 2, 2), { sender } = accountBackupFromMaster(master, "active");
    jest.spyOn(XianClient.prototype, "getChainId").mockResolvedValue("local-test");
    let locksAt = Infinity, asked = 0;
    const wallet = createWalletController();
    jest.spyOn(XianClient.prototype, "getState").mockImplementation(async (contract, variable, keys) => {
      if (++asked === locksAt) await wallet.lock();
      if (variable === "policy") return { version: 2, transition_chi: 1000 };
      if (contract === "_accounts") return keys?.[0] === sender ? master.record : null;
      return variable === "balances" ? { __fixed__: "100" } : variable === "S" ? 500 : null;
    });
    await wallet.createWallet({ password: "wallet-password", privateKey: VALID_PRIVATE_KEY });
    await wallet.meetNetwork();
    await wallet.openAccountFile(await exportAccountMaster(master, "password of the file"), "password of the file");
    asked = 0;
    await wallet.saveKeyChangeBackup("password of the file");
    // The last thing it reads, when the file is already made.
    locksAt = asked * 2;
    await expect(wallet.saveKeyChangeBackup("password of the file")).rejects.toThrow(/locked|changed/);
    jest.restoreAllMocks();
  }, 60_000);
});

it.each(["http://127.0.0.1:26657", "http://127.0.0.1:36657"])(
  "refuses receive and account creation when %s serves another chain", async rpcUrl => {
    mockStoredState = null;
    mockStoredSession = null;
    jest.spyOn(XianClient.prototype, "getChainId").mockResolvedValue("different-chain");
    jest.spyOn(XianClient.prototype, "getState").mockResolvedValue(null);
    try {
      const controller = createWalletController();
      await controller.createWallet({
        password: "wallet-password", privateKey: VALID_PRIVATE_KEY, rpcUrl, chainId: "expected-chain"
      });
      await expect(controller.receiveAddress()).rejects.toThrow(/runs chain different-chain, but the network is set to expected-chain/);
      await expect(controller.meetNetwork()).rejects.toThrow(/runs chain different-chain, but the network is set to expected-chain/);
    } finally {
      jest.restoreAllMocks();
    }
  }
);

it("restores the keys of an account of a strict network, and finds them again after locking", async () => {
  mockStoredState = null;
  mockStoredSession = null;
  const master = createAccountMaster("native-test", undefined, 0, "77".repeat(32), 2, 2), { sender } = accountBackupFromMaster(master, "active");
  jest.spyOn(XianClient.prototype, "getChainId").mockResolvedValue("native-test");
  jest.spyOn(XianClient.prototype, "getNonce").mockResolvedValue(0);
  jest.spyOn(XianClient.prototype, "getState").mockImplementation(async (_, variable, keys) =>
    variable === "policy" ? { version: 2, transition_chi: 1000 } : keys?.[0] === sender ? master.record : null);
  try {
    const controller = createWalletController();
    await controller.createWallet({ password: "wallet-password", privateKey: VALID_PRIVATE_KEY });
    await controller.meetNetwork();
    await expect(controller.receiveAddress()).rejects.toThrow(/can't be used here/);
    const otherAccountKey = mockStoredState!.encryptedPrivateKey;
    const password = "master-test-password";
    await controller.openAccountFile(await encryptAccountBackup(accountBackupFromMaster(master, "active"), password), password);
    expect(mockStoredState!.accounts!.map(({ name }) => name)).toEqual(["Account 1", "Recovered account"]);
    await controller.lock();
    await controller.unlock("wallet-password");
    expect((await loadUnlockedWalletMaterial())?.state.publicKey).toBe(sender);
    const validations = jest.mocked(parseAccountVault);
    validations.mockClear();
    expect((await loadUnlockedWalletMaterial())?.state.publicKey).toBe(sender);
    expect(validations.mock.calls.length).toBe(0);
    await expect(controller.receiveAddress()).resolves.toBe(sender);
    const signingKey = mockStoredState!.encryptedPrivateKey;
    mockStoredState!.encryptedPrivateKey = otherAccountKey;
    expect(await loadUnlockedWalletMaterial()).toBeNull();
    mockStoredState!.encryptedPrivateKey = signingKey;
    await controller.unlock("wallet-password");
    validations.mockClear();
    expect((await loadUnlockedWalletMaterial())?.state.publicKey).toBe(sender);
    expect(validations.mock.calls.length).toBe(1);
    const vault = mockStoredState!.encryptedAccountVault!;
    mockStoredState!.encryptedAccountVault = vault.slice(1);
    expect(await loadUnlockedWalletMaterial()).toBeNull();
    expect(mockStoredSession).toBeNull();
    mockStoredState!.encryptedAccountVault = vault;
    await controller.unlock("wallet-password");
    await controller.lock();
    expect(await loadUnlockedWalletMaterial()).toBeNull();
    await controller.unlock("wallet-password");
    const deadline = mockStoredSession!.expiresAt;
    const clock = jest.spyOn(Date, "now");
    const sdk = jest.requireActual<typeof import("@xian-tech/client")>("@xian-tech/client");
    validations.mockImplementationOnce(value => {
      const checked = sdk.parseAccountVault(value);
      clock.mockReturnValue(deadline);
      return checked;
    });
    expect(await loadUnlockedWalletMaterial()).toBeNull();
  } finally {
    jest.restoreAllMocks();
  }
}, 60_000);
