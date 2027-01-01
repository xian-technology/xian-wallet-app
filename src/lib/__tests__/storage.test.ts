import { beforeEach, describe, expect, it, jest } from "@jest/globals";

const mockAsyncStorage = {
  getItem: jest.fn(),
  setItem: jest.fn(),
  removeItem: jest.fn(),
};

const mockSecureStore = {
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: "WHEN_UNLOCKED_THIS_DEVICE_ONLY",
};

jest.mock("@react-native-async-storage/async-storage", () => ({
  __esModule: true,
  default: {
    getItem: (...args: unknown[]) => mockAsyncStorage.getItem(...args),
    setItem: (...args: unknown[]) => mockAsyncStorage.setItem(...args),
    removeItem: (...args: unknown[]) => mockAsyncStorage.removeItem(...args),
  },
  ...mockAsyncStorage,
}));
jest.mock("expo-secure-store", () => ({
  getItemAsync: (...args: unknown[]) => mockSecureStore.getItemAsync(...args),
  setItemAsync: (...args: unknown[]) => mockSecureStore.setItemAsync(...args),
  deleteItemAsync: (...args: unknown[]) => mockSecureStore.deleteItemAsync(...args),
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: "WHEN_UNLOCKED_THIS_DEVICE_ONLY",
}));
jest.mock(
  "@xian-tech/provider",
  () => ({
    xianDappPoliciesHaveSameScope: (left: any, right: any) => {
      const sameMethods =
        Array.isArray(left.methods) &&
        Array.isArray(right.methods) &&
        left.methods.length === right.methods.length &&
        left.methods.every((method: string) => right.methods.includes(method));
      const leftScope = left.argumentScope === "any" ? "any" : "exact";
      const rightScope = right.argumentScope === "any" ? "any" : "exact";
      return (
        left.origin === right.origin &&
        left.account === right.account &&
        left.chainId === right.chainId &&
        left.contract === right.contract &&
        left.function === right.function &&
        sameMethods &&
        leftScope === rightScope &&
        (leftScope === "any" ||
          JSON.stringify(left.kwargs ?? {}) === JSON.stringify(right.kwargs ?? {}))
      );
    },
  }),
  { virtual: true }
);

import {
  clearWalletState,
  loadWalletState,
  replaceWalletState,
  type StoredWalletState,
  clearUnlockedSession,
  loadDexAvailability,
  loadRememberedNames,
  rememberName,
  loadSentForSite,
  saveSentForSite,
  loadBiometricSessionKey,
  loadUnlockedSession,
  removeTrustedDappPolicy,
  saveDexAvailability,
  saveUnlockedSession,
  touchTrustedDappPolicy,
  updateWalletState,
  upsertTrustedDappPolicy,
} from "../storage";
import type { XianDappPolicy } from "@xian-tech/provider";
import { loadMissingAssetIcons } from "../asset-icons";

describe("wallet state replacement", () => {
  let saved: string | null;
  const wallet = (name: string) => ({ publicKey: "", encryptedPrivateKey: "", activeAccountIndex: 0, networkPresets: [], accounts: [{ index: 0, name, publicKey: name, encryptedPrivateKey: "cipher" }] }) as unknown as StoredWalletState;
  const initial = wallet("initial"), replacement = wallet("replacement");

  beforeEach(() => {
    saved = JSON.stringify(initial);
    mockAsyncStorage.getItem.mockImplementation(async () => saved);
    mockAsyncStorage.setItem.mockImplementation(async (...args: unknown[]) => { saved = String(args[1]); });
    mockAsyncStorage.removeItem.mockImplementation(async () => { saved = null; });
  });

  it("queues removal after an in-flight change", async () => {
    let release!: () => void, entered!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const waiting = new Promise<void>(resolve => { entered = resolve; });
    mockAsyncStorage.setItem.mockImplementationOnce(async (...args: unknown[]) => {
      entered(); await gate; saved = String(args[1]);
    });
    const change = updateWalletState(() => replacement);
    await waiting;
    const removal = clearWalletState();
    release();
    await expect(change).resolves.toEqual(replacement);
    await removal;
    expect(await loadWalletState()).toBeNull();
    await replaceWalletState(replacement);
    expect(await loadWalletState()).toEqual(replacement);
  });

  it("permits retry after a failed write without poisoning the queue", async () => {
    mockAsyncStorage.setItem.mockImplementationOnce(async () => { throw new Error("disk full"); });
    await expect(updateWalletState(() => replacement)).rejects.toThrow("disk full");
    expect(await loadWalletState()).toEqual(initial);
    await updateWalletState(() => replacement);
    expect(await loadWalletState()).toEqual(replacement);
  });
});

describe("overlapping wallet changes", () => {
  let saved: string | null;
  const rule = { id: "rule", origin: "wc:a", methods: ["xian_sendCall"] } as unknown as XianDappPolicy;
  const wallet = {
    publicKey: "", encryptedPrivateKey: "", activeAccountIndex: 0, accounts: [{ index: 0, name: "Account 1", publicKey: "account", encryptedPrivateKey: "cipher" }],
    networkPresets: [], activeNetworkId: "local", connectedOrigins: [],
    trustedDappPolicies: [rule], watchedAssets: [{ contract: "currency" }, { contract: "con_gone" }]
  } as unknown as StoredWalletState;

  beforeEach(() => {
    saved = JSON.stringify(wallet);
    mockAsyncStorage.getItem.mockImplementation(async () => saved);
    mockAsyncStorage.setItem.mockImplementation(async (...args: unknown[]) => { saved = String(args[1]); });
  });

  it("keeps a rule revoked while it is being used and another one is added", async () => {
    await Promise.all([
      touchTrustedDappPolicy("rule"),
      upsertTrustedDappPolicy({ ...rule, id: "other", origin: "wc:b" }),
      removeTrustedDappPolicy("rule"),
      touchTrustedDappPolicy("rule"),
    ]);
    expect((await loadWalletState())!.trustedDappPolicies).toEqual([expect.objectContaining({ id: "other" })]);
  });

  it("changes nothing without a wallet", async () => {
    saved = null;
    const update = jest.fn((state: StoredWalletState) => state);
    await expect(updateWalletState(update)).resolves.toBeNull();
    expect(update).not.toHaveBeenCalled();
    expect(saved).toBeNull();
  });

  it("keeps what the user changed while token metadata was loading", async () => {
    let answer!: () => void;
    const slow = new Promise<void>((resolve) => { answer = resolve; });
    const loading = loadMissingAssetIcons(wallet, async (contract) => {
      await slow;
      if (contract === "con_gone") throw new Error("Module con_gone not found");
      return { logoUrl: "https://x.example/logo.png", logoSvg: null };
    });
    await removeTrustedDappPolicy("rule");
    await updateWalletState((state) => ({ ...state, seedSource: "privateKey" }));
    answer();
    const result = await loading;

    expect(result).toEqual(await loadWalletState());
    expect(result).toMatchObject({
      seedSource: "privateKey",
      trustedDappPolicies: [],
      watchedAssets: [{ contract: "currency", icon: "https://x.example/logo.png" }, { contract: "con_gone" }],
      assetNetworkStates: { local: { con_gone: { status: "not_found" } } },
    });
  });

  it("prefers the icon on the chain to one on a server that would see who is looking", async () => {
    const result = await loadMissingAssetIcons(wallet, async () => ({ logoUrl: "https://x.example/logo.png", logoSvg: "<svg/>" }));
    expect(result.watchedAssets[0]).toMatchObject({ icon: "<svg/>" });
  });

  it("does not write when no metadata was found", async () => {
    mockAsyncStorage.setItem.mockClear();
    const result = await loadMissingAssetIcons(wallet, async () => { throw new Error("offline"); });
    expect(result).toBe(wallet);
    expect(mockAsyncStorage.setItem).not.toHaveBeenCalled();
  });
});

describe("the address in use", () => {
  let saved: string;
  // As version 0.6.3 stored it: the old address in use, and nothing about the networks.
  const earlier = {
    publicKey: "old address", encryptedPrivateKey: "old key", activeNetworkId: "first", watchedAssets: [], connectedOrigins: [],
    networkPresets: [{ id: "first", rpcUrl: "http://first" }, { id: "second", rpcUrl: "http://second" }]
  };

  beforeEach(() => {
    saved = JSON.stringify(earlier);
    mockAsyncStorage.getItem.mockImplementation(async () => saved);
    mockAsyncStorage.setItem.mockImplementation(async (...args: unknown[]) => { saved = String(args[1]); });
  });

  it("is none in a wallet of an earlier version until the network was met", async () => {
    expect(await loadWalletState()).toMatchObject({
      publicKey: "", encryptedPrivateKey: "",
      accounts: [{ index: 0, name: "Account 1", publicKey: "old address", encryptedPrivateKey: "old key" }]
    });
  });

  it("follows a change of the network", async () => {
    const facts = { old: [], shown: {}, searched: true };
    saved = JSON.stringify({
      ...earlier,
      lastChains: { first: { rpcUrl: "http://first", chainId: "a" }, second: { rpcUrl: "http://second", chainId: "b" } },
      knownChains: { a: { ...facts, strict: false }, b: { ...facts, strict: true } }
    });
    expect((await loadWalletState())!.publicKey).toBe("old address");
    const changed = await updateWalletState((state) => ({ ...state, activeNetworkId: "second" }));
    expect(changed!.publicKey).toBe("");
    expect(JSON.parse(saved).publicKey).toBe("");
  });
});

describe("secure storage adapter", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("treats SecureStore read failures as an absent unlocked session", async () => {
    rejectSecureStoreGetOnce(new Error("A required entitlement isn't present."));

    await expect(loadUnlockedSession()).resolves.toBeNull();
  });

  it("treats SecureStore read failures as an absent biometric session", async () => {
    rejectSecureStoreGetOnce(new Error("A required entitlement isn't present."));

    await expect(loadBiometricSessionKey()).resolves.toBeNull();
  });

  it("does not fail session clearing when SecureStore delete is unavailable", async () => {
    rejectSecureStoreDelete(new Error("A required entitlement isn't present."));

    await expect(clearUnlockedSession()).resolves.toBeUndefined();
  });

  it("stores only a device-bound versioned unlocked session", async () => {
    const session = {
      version: 2 as const,
      sessionKey: "wrapped-session-key",
      expiresAt: Date.now() + 60_000,
    };

    await saveUnlockedSession(session);

    expect(mockSecureStore.setItemAsync).toHaveBeenCalledWith(
      "xian_unlocked_session",
      JSON.stringify(session),
      {
        keychainAccessible: "WHEN_UNLOCKED_THIS_DEVICE_ONLY",
        keychainService: "xian_unlocked_session",
      }
    );
  });

  it("deletes legacy unlocked sessions containing raw secrets and stays locked", async () => {
    mockSecureStoreGetOnce(JSON.stringify({
      privateKey: "11".repeat(32),
      mnemonic: "legacy mnemonic",
      sessionKey: "legacy-session-key",
      expiresAt: Date.now() + 60_000,
    }));

    await expect(loadUnlockedSession()).resolves.toBeNull();
    expect(mockSecureStore.deleteItemAsync).toHaveBeenCalledWith(
      "xian_unlocked_session",
      {
        keychainAccessible: "WHEN_UNLOCKED_THIS_DEVICE_ONLY",
        keychainService: "xian_unlocked_session",
      }
    );
  });

  it("deletes malformed versioned sessions instead of partially restoring them", async () => {
    mockSecureStoreGetOnce(JSON.stringify({
      version: 2,
      sessionKey: 7,
      expiresAt: Date.now() + 60_000,
    }));

    await expect(loadUnlockedSession()).resolves.toBeNull();
    expect(mockSecureStore.deleteItemAsync).toHaveBeenCalledTimes(1);
  });

  it("stores positive DEX availability per network key", async () => {
    mockAsyncStorageGetOnce(JSON.stringify([
      {
        networkKey: "other|http://rpc",
        contract: "con_dex",
        checkedAt: "2026-06-05T00:00:00.000Z",
      },
    ]));

    await saveDexAvailability({
      networkKey: "local|http://127.0.0.1:26657",
      contract: "con_dex",
      checkedAt: "2026-06-05T12:00:00.000Z",
    });

    const stored = JSON.parse(String((mockAsyncStorage.setItem as jest.Mock).mock.calls[0]?.[1]));
    expect(stored).toEqual([
      {
        networkKey: "local|http://127.0.0.1:26657",
        contract: "con_dex",
        checkedAt: "2026-06-05T12:00:00.000Z",
      },
      {
        networkKey: "other|http://rpc",
        contract: "con_dex",
        checkedAt: "2026-06-05T00:00:00.000Z",
      },
    ]);

    mockAsyncStorageGetOnce(JSON.stringify(stored));
    await expect(loadDexAvailability("local|http://127.0.0.1:26657")).resolves.toEqual({
      networkKey: "local|http://127.0.0.1:26657",
      contract: "con_dex",
      checkedAt: "2026-06-05T12:00:00.000Z",
    });
  });
});

describe("remembered names", () => {
  it("keeps each name once per account and network", async () => {
    let saved: string | null = null;
    (mockAsyncStorage.getItem as jest.Mock).mockImplementation(async () => saved);
    (mockAsyncStorage.setItem as jest.Mock).mockImplementation(async (...args: unknown[]) => { saved = String(args[1]); });
    await expect(loadRememberedNames("local|alice")).resolves.toEqual([]);
    await rememberName("local|alice", "alice");
    await rememberName("local|alice", "wonder");
    await rememberName("local|alice", "alice");
    await rememberName("local|bob", "bob");
    await expect(loadRememberedNames("local|alice")).resolves.toEqual(["wonder", "alice"]);
    await expect(loadRememberedNames("local|bob")).resolves.toEqual(["bob"]);

    for (const broken of ["{", "7", "null", JSON.stringify({ "local|alice": "alice" })]) {
      saved = broken;
      await expect(loadRememberedNames("local|alice")).resolves.toEqual([]);
    }
  });
});

describe("transactions sent for sites", () => {
  const hash = "ab".repeat(32);
  const old = "cd".repeat(32);
  let saved: string | null;
  beforeEach(() => {
    saved = null;
    mockAsyncStorage.getItem.mockImplementation(async () => saved);
    mockAsyncStorage.setItem.mockImplementation(async (...args: unknown[]) => { saved = String(args[1]); });
  });

  it("uses only durable entries and never accepts a silent write failure", async () => {
    saved = JSON.stringify([["other:1", old]]);
    mockAsyncStorage.setItem.mockImplementationOnce(async () => { throw new Error("storage full"); });
    await expect(saveSentForSite("manual:1", hash)).rejects.toThrow();
    await expect(loadSentForSite("manual:1")).resolves.toBeUndefined();
    mockAsyncStorage.setItem.mockImplementationOnce(async () => undefined);
    await expect(saveSentForSite("manual:1", hash)).rejects.toThrow();
    await expect(loadSentForSite("other:1")).resolves.toMatchObject({ txHash: old, status: "prepared" });
    await saveSentForSite("manual:1", hash);
    await expect(loadSentForSite("manual:1")).resolves.toMatchObject({ txHash: hash, status: "prepared" });
    await expect(loadSentForSite("other:1")).resolves.toMatchObject({ txHash: old });
  });

  it("never replaces the site journal when reading it failed", async () => {
    const before = mockAsyncStorage.setItem.mock.calls.length;
    mockAsyncStorage.getItem.mockImplementationOnce(async () => { throw new Error("storage unavailable"); });
    await expect(saveSentForSite("automatic:1", hash)).rejects.toThrow();
    expect(mockAsyncStorage.setItem.mock.calls).toHaveLength(before);
    await expect(loadSentForSite("automatic:1")).resolves.toBeUndefined();
  });

  it.each(["{", "null", "7", "[null, 3]", '[["site:1","broken"]]',
    JSON.stringify([["s:1", hash, "bad-status", 1]])])("refuses a corrupt journal %s without replacing it", async broken => {
    saved = broken;
    await expect(loadSentForSite("site:0")).rejects.toThrow();
    await expect(saveSentForSite("site:0", hash)).rejects.toThrow();
    expect(saved).toBe(broken);
  });

  it("keeps live entries through a longer request expiry and discards only expired entries", async () => {
    const start = Date.now();
    const day = 86_400_000;
    const clock = jest.spyOn(Date, "now").mockReturnValue(start);
    try {
      await saveSentForSite("short", hash);
      const later = Math.ceil((start + 10 * day) / 1000);
      await saveSentForSite("long", hash, "prepared", later);
      clock.mockReturnValue(start + 7 * day);
      await expect(loadSentForSite("short")).resolves.toBeUndefined();
      await expect(loadSentForSite("long")).resolves.toMatchObject({ txHash: hash });
      clock.mockReturnValue(later * 1000);
      await expect(loadSentForSite("long")).resolves.toBeUndefined();
    } finally { clock.mockRestore(); }
  });

  it("preserves live entries beyond 50 concurrent sends across a restart", async () => {
    await Promise.all(Array.from({ length: 51 }, (_, id) => saveSentForSite(`site:${id}`, hash)));
    await saveSentForSite("site:1", hash, "submitted");
    await saveSentForSite("site:2", hash, "rejected");
    let fresh!: typeof import("../storage");
    jest.isolateModules(() => { fresh = require("../storage"); });
    await expect(fresh.loadSentForSite("site:0")).resolves.toMatchObject({ status: "prepared" });
    await expect(fresh.loadSentForSite("site:1")).resolves.toMatchObject({ status: "submitted", txHash: hash });
    await expect(fresh.loadSentForSite("site:2")).resolves.toMatchObject({ status: "rejected" });
    await expect(fresh.loadSentForSite("other:1")).resolves.toBeUndefined();
    await expect(fresh.saveSentForSite("site:1", old)).rejects.toThrow();
    await expect(fresh.saveSentForSite("site:0", old, "submitted")).rejects.toThrow();
    await expect(fresh.saveSentForSite("site:1", hash, "rejected")).rejects.toThrow();
  });
});

function rejectSecureStoreGetOnce(error: Error): void {
  (
    mockSecureStore.getItemAsync as unknown as {
      mockRejectedValueOnce: (value: Error) => void;
    }
  ).mockRejectedValueOnce(error);
}

function mockSecureStoreGetOnce(value: unknown): void {
  (
    mockSecureStore.getItemAsync as unknown as {
      mockResolvedValueOnce: (value: unknown) => void;
    }
  ).mockResolvedValueOnce(value);
}

function rejectSecureStoreDelete(error: Error): void {
  (
    mockSecureStore.deleteItemAsync as unknown as {
      mockRejectedValue: (value: Error) => void;
    }
  ).mockRejectedValue(error);
}

function mockAsyncStorageGetOnce(value: unknown): void {
  (
    mockAsyncStorage.getItem as unknown as {
      mockResolvedValueOnce: (value: unknown) => void;
    }
  ).mockResolvedValueOnce(value);
}
