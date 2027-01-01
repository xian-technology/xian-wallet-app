import AsyncStorage from "@react-native-async-storage/async-storage";
import { XianClient } from "@xian-tech/client";
import { createPrivatePayments } from "../private-payments";
import { privateHistoryOptions, type PrivateNodePin, type PrivateWalletPlatform } from "@xian-tech/client/matrict-product";
import { activityNetworkKey, loadLocalActivityTxs } from "../local-activity";
import { XianRpcClient } from "../rpc-client";

let mockPlatform: PrivateWalletPlatform;
const mockSend = jest.fn();
const mockFeeCap = jest.fn();
const mockEstimate = jest.fn();
const mockFeePolicy = jest.fn();
const mockGetState = jest.fn();
const mockPin: PrivateNodePin = {
  version: 1, trust: "validating-node", rpc_url: "http://localhost/", chain_id: "chain",
  first_block_hash: "1".repeat(64), pool_id: "2".repeat(64),
};
jest.mock("@xian-tech/client/matrict", () => ({
  ...jest.requireActual("@xian-tech/client/matrict"),
  loadPrivatePaymentFeeCap: (...args: unknown[]) => mockFeeCap(...args),
  createMatRiCTHistoryLoader: () => async () => { throw Error("Unexpected ledger scan"); },
  loadMatRiCTCheckpoint: async () => ({ height: 12 }),
}));
jest.mock("@xian-tech/client/matrict-product", () => {
  const actual = jest.requireActual("@xian-tech/client/matrict-product");
  return { ...actual, PrivateWalletProduct: class extends actual.PrivateWalletProduct {
    constructor(platform: PrivateWalletPlatform) { super(platform); mockPlatform = platform; }
  } };
});
const wallet = {
  publicKey: "a".repeat(64), activeNetworkId: "local", rpcUrl: "http://localhost", networkPresets: [{ id: "local", chainId: "chain" }],
  privateProfiles: [{ network: "local", pin: mockPin, backup: "{}" }], walletEncryption: { version: 1 },
};
let mockStored: Record<string, unknown> = wallet;
/** What another part of the wallet writes while the private wallet saves. */
let mockMeanwhile: Record<string, unknown> = {};
const mockReason = jest.fn(async (): Promise<string | null> => null);
jest.mock("../wallet-controller", () => ({
  reasonNotReady: () => mockReason(),
  privateSessionGeneration: () => 1,
  loadUnlockedWalletMaterial: async () => {
    const state = mockStored;
    mockStored = { ...mockStored, ...mockMeanwhile };
    return { privateKey: "test", state };
  },
}));
jest.mock("../storage", () => ({
  updateWalletState: async (update: (state: object) => typeof mockStored) => (mockStored = update(mockStored)),
}));
beforeEach(() => {
  mockGetState.mockClear().mockImplementation(async (_contract, variable) => variable === "balances" ? { __fixed__: "100" } : null);
  mockFeePolicy.mockResolvedValue({ txFeeMode: "paid_metered", chiRate: 500n, maxTxChi: 200_000 });
  mockStored = wallet;
  mockMeanwhile = {};
});
jest.mock("../network-client", () => ({ rpcClientForState: () => ({ sendCall: mockSend, estimatePrivateAllowance: mockEstimate, getFeePolicy: mockFeePolicy, getState: mockGetState }) }));

it("rejects a withdrawal over the selected network's maximum before proving or signing", async () => {
  const prove = jest.fn();
  mockFeeCap.mockResolvedValue(4_000);
  const product = createPrivatePayments(prove);
  await expect(product.run({
    action: "prepare", password: "example",
    intent: { op: "withdraw", amount: "10", recipient: "b".repeat(64), chi: 44_000 },
  })).rejects.toThrow(/4000/);
  expect(mockFeeCap).toHaveBeenCalledWith(privateHistoryOptions(mockPin));
  expect(prove).not.toHaveBeenCalled();
  expect(mockSend).not.toHaveBeenCalled();
});

it("says before anything is prepared that an account needs new keys", async () => {
  mockReason.mockResolvedValueOnce("This account needs new keys.");
  const prove = jest.fn();
  await expect(createPrivatePayments(prove).run({
    action: "prepare", password: "example", intent: { op: "allowance", amount: "10", recipient: "", chi: "estimate" },
  })).rejects.toThrow("This account needs new keys.");
  expect(prove).not.toHaveBeenCalled();
});

it("estimates the public allowance using the pinned network's budget", async () => {
  mockFeeCap.mockResolvedValue(410);
  mockEstimate.mockResolvedValue(409);
  const product = createPrivatePayments(jest.fn());
  const { review } = await product.run({
    action: "prepare", password: "example",
    intent: { op: "allowance", amount: "10", recipient: "", chi: "estimate" },
  });
  expect(mockEstimate).toHaveBeenCalledWith("a".repeat(64), {
    contract: "currency", function: "approve",
    kwargs: { to: "con_native_shielded_pool", amount: { __fixed__: "0.0000001" } },
  }, 410);
  expect(review?.chi).toBe(409);
});

it("reads the price of chi and the public XIAN from the selected node", async () => {
  createPrivatePayments(jest.fn());
  mockFeePolicy.mockResolvedValueOnce({ txFeeMode: "paid_metered", chiRate: 500n, maxTxChi: 200_000 }).mockResolvedValueOnce({ txFeeMode: "free_metered" });
  expect(await mockPlatform.chiRate!()).toBe(500n);
  await expect(mockPlatform.chiRate!()).rejects.toThrow("paid network");
  mockGetState.mockImplementation(async (_contract, variable) => (variable === "balances" ? { __fixed__: "1.5" } : null));
  expect(await mockPlatform.funds!("payer")).toEqual({ balance: "150000000", allowance: "0" });
  expect(mockGetState.mock.calls).toEqual([
    ["currency", "balances", ["payer"]],
    ["currency", "approvals", ["payer", "con_native_shielded_pool"]],
  ]);
});

it("invalidates old reviews before local signing when an account or screen leaves and returns", async () => {
  const product = createPrivatePayments(async () => { throw Error("not used"); });
  const initial = JSON.stringify(await mockPlatform.identity());
  const guard = async () => { if (JSON.stringify(await mockPlatform.identity()) !== initial) throw Error("stale context"); };
  const signed = jest.fn(), persisted = jest.fn();
  mockSend.mockImplementation(async ({ beforeSign }) => {
    product.dispose(); product.activate(); await beforeSign(); signed();
  });
  await expect(mockPlatform.send({ contract: "currency", function: "approve", kwargs: {} }, 450, guard, persisted)).rejects.toThrow("stale context");
  expect(signed).not.toHaveBeenCalled(); expect(persisted).not.toHaveBeenCalled();
  product.dispose(); await expect(mockPlatform.identity()).rejects.toThrow("screen changed");
});

it.each(["timeout", "unknown"])("keeps a private approval pending without its record on %s", async outcome => {
  await AsyncStorage.clear();
  createPrivatePayments(jest.fn());
  const hash = "B".repeat(64);
  const persist = jest.fn(async () => undefined);
  const prepared = { txHash: hash, json: "signed record", rpcHex: "0123", rpcBase64: "ASM=" };
  const rpc = new XianRpcClient(wallet.rpcUrl, { expectedChainId: mockPin.chain_id });
  mockSend.mockImplementationOnce(request => rpc.sendCall(request));
  jest.spyOn(XianClient.prototype, "getChainId").mockResolvedValueOnce(mockPin.chain_id);
  jest.spyOn(XianClient.prototype, "sendTx").mockImplementationOnce(async ({ onPreparedTransaction }) => {
    await onPreparedTransaction?.(prepared);
    expect(persist).toHaveBeenCalledWith(prepared);
    expect(await loadLocalActivityTxs(activityNetworkKey(wallet))).toHaveLength(1);
    if (outcome === "timeout") throw Error("receipt lookup timed out");
    return { submitted: false, finalized: false, admission: "unknown", txHash: hash, message: "private record" } as never;
  });
  try {
    await expect(mockPlatform.send({
      contract: "con_native_shielded_pool", function: "pay", kwargs: { record: "private record" },
    }, 450, async () => undefined, persist)).rejects.toThrow(outcome === "timeout" ? /receipt lookup timed out/ : /check its status/i);
    expect(await AsyncStorage.getItem("xian_pending_sends")).toContain(hash);
    const switched = { ...wallet, networkPresets: [{ id: "local", chainId: "other" }] };
    expect(await loadLocalActivityTxs(activityNetworkKey(switched))).toEqual([]);
    expect(await loadLocalActivityTxs(activityNetworkKey(wallet))).toMatchObject([{
      tx_hash: hash, contract: "con_native_shielded_pool", function: "pay", local_status: "pending",
    }]);
    expect(await AsyncStorage.getItem("xian_local_activity")).not.toContain("private record");
  } finally {
    jest.restoreAllMocks();
    await AsyncStorage.clear();
  }
});

describe("saving private money", () => {
  const next = { network: "local", pin: mockPin, backup: '{"spent":1}' };
  const save = () => mockPlatform.save("local", wallet.privateProfiles[0]!, next);
  beforeEach(() => { createPrivatePayments(jest.fn()); });

  it("is not lost when the balances are written at the same time", async () => {
    mockMeanwhile = { assetNetworkStates: { local: { currency: { status: "available" } } } };
    await save();
    expect(mockStored).toEqual({ ...wallet, ...mockMeanwhile, privateProfiles: [next] });
  });

  it("starts with a wallet that has none", async () => {
    const { privateProfiles: _none, ...fresh } = wallet;
    mockStored = fresh;
    expect(await mockPlatform.read("local")).toBeNull();
    await mockPlatform.save("local", null, next);
    expect(mockStored).toEqual({ ...fresh, privateProfiles: [next] });
  });

  it.each([
    ["the profile", { privateProfiles: [{ ...next, backup: "newer" }] }],
    ["the network", { activeNetworkId: "other" }],
    ["the account", { publicKey: "b".repeat(64) }],
    ["the wallet", { walletEncryption: { version: 2 } }],
  ])("is refused when %s changed meanwhile", async (_what, change) => {
    mockMeanwhile = change;
    await expect(save()).rejects.toThrow("changed before saving");
    expect(mockStored).toEqual({ ...wallet, ...change });
  });
});
