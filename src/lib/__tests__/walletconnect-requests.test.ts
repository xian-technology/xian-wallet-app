import { beforeEach, describe, expect, it, jest } from "@jest/globals";

const MOCK_ACCOUNT = "ab".repeat(32);
/** A network that the wallet has met. */
const MOCK_MET = {
  activeNetworkId: "local",
  networkPresets: [{ id: "local", name: "Local", rpcUrl: "http://127.0.0.1:26657", chainId: "xian-1" }],
  knownChains: { "xian-1": { strict: true, old: [], shown: {}, searched: true } },
};
const MOCK_CHAIN_ID = "xian-devnet-1";

type Handler = (event: unknown) => void;

const mockHandlers = new Map<string, Handler>();
const mockRespondSessionRequest = jest.fn(async (_input: unknown) => undefined);
const mockBroadcast = jest.fn() as jest.Mock;
const mockSignTransaction = jest.fn(async (_key: string, tx: unknown) => tx);
const mockSigningChainId = jest.fn(async () => MOCK_CHAIN_ID) as jest.Mock;
const mockEstimateChi = jest.fn() as jest.Mock;
const mockGetState = jest.fn(async (..._key: unknown[]): Promise<unknown> => ({ status: "waiting", contract_name: "currency", amount: 5, to: "bob" }));
const mockApproveSession = jest.fn() as jest.Mock;
const mockRejectSession = jest.fn() as jest.Mock;
const mockDisconnectSession = jest.fn(async (_input: { topic: string }) => undefined);
let mockOtherSessions: Record<string, object> = {};
const mockReceiptWithin = jest.fn(async (..._args: unknown[]): Promise<unknown> => null);
const APPROVED_AT = Date.UTC(2026, 11, 24, 16, 56);
const mockExpiry = APPROVED_AT / 1000 + 7 * 24 * 3600;

jest.mock("@walletconnect/react-native-compat", () => ({}));
jest.mock("fast-text-encoding", () => ({}));
jest.mock("expo-constants", () => ({
  __esModule: true,
  default: { expoConfig: { extra: { walletConnectProjectId: "test-project" } } },
}));
jest.mock("expo-linking", () => ({
  getInitialURL: () => mockInitialUrl(),
  addEventListener: (_event: string, listener: (event: { url: string }) => void) => {
    mockLinkListener = listener;
    return { remove: jest.fn() };
  },
}));
const mockCore = jest.fn();
const mockInitialUrl = jest.fn(async (): Promise<string | null> => null);
let mockLinkListener: (event: { url: string }) => void = () => undefined;
const mockPair = jest.fn(async (_input: { uri: string }) => undefined);
jest.mock("@walletconnect/core", () => ({ Core: class { constructor(options: unknown) { mockCore(options); } } }));
jest.mock(
  "@walletconnect/jsonrpc-utils",
  () => ({
    formatJsonRpcResult: (id: number, result: unknown) => ({ id, result }),
    formatJsonRpcError: (id: number, error: unknown) => ({ id, error }),
  }));
jest.mock(
  "@walletconnect/utils",
  () => ({ getSdkError: (reason: string) => ({ code: 0, message: reason }) }));
jest.mock(
  "@reown/walletkit",
  () => ({
    WalletKit: {
      init: jest.fn(async () => ({
        on: (event: string, handler: Handler) => mockHandlers.set(event, handler),
        getActiveSessions: () => ({
          ...mockOtherSessions,
          topic: { topic: "topic", expiry: mockExpiry, peer: { metadata: { name: "Dapp" } } },
        }),
        pair: (input: { uri: string }) => mockPair(input),
        respondSessionRequest: (input: unknown) => mockRespondSessionRequest(input),
        approveSession: (input: unknown) => mockApproveSession(input),
        rejectSession: (input: unknown) => mockRejectSession(input),
        disconnectSession: (input: { topic: string }) => mockDisconnectSession(input),
      })),
    },
  }));
jest.mock(
  "@xian-tech/client",
  () => ({
    createXianMessageSigningPayload: jest.fn(() => "payload"),
    feeReservation: jest.requireActual<typeof import("@xian-tech/client")>("@xian-tech/client").feeReservation,
    uncheckedAddressText: jest.requireActual<typeof import("@xian-tech/client")>("@xian-tech/client").uncheckedAddressText,
  }));
jest.mock(
  "@xian-tech/provider",
  () => ({
    // Reading a request and the parts about the treasury are the real ones.
    ...jest.requireActual<object>("../../../node_modules/@xian-tech/provider/dist/treasury.js"),
    assertExpectedSender: jest.requireActual<typeof import("@xian-tech/provider")>(
      "../../../node_modules/@xian-tech/provider/dist/provider.js"
    ).assertExpectedSender,
    createXianDappPolicyForRequest: jest.fn(() => null),
    findMatchingXianDappPolicy: jest.fn(() => ({ matched: false })),
    parseXianDappAction: jest.requireActual<{ parseXianDappAction: unknown }>("../../../node_modules/@xian-tech/provider/dist/permissions.js").parseXianDappAction,
    xianChainIdFromCaip2: (value: string) =>
      value.startsWith("xian:") ? value.slice("xian:".length) : null,
  }),
  // Jest cannot resolve the package: it exports only an "import" condition.
  // Every other mocked package resolves, so only this mock is virtual (a
  // virtual mock of a resolvable package leaks into later test files).
  { virtual: true }
);
const mockSentForSites = new Map<string, { txHash: string; status: string }>();
jest.mock("../storage", () => ({
  loadSentForSite: jest.fn(async (request: string) => mockSentForSites.get(request)),
  saveSentForSite: jest.fn(async (request: string, txHash: string, status: string = "prepared") => { mockSentForSites.set(request, { txHash, status }); }),
  loadWalletState: jest.fn(async () => null),
  updateWalletState: jest.fn(async () => null),
  touchTrustedDappPolicy: jest.fn(async () => undefined),
  upsertTrustedDappPolicy: jest.fn(async () => undefined),
}));
jest.mock("../wallet-controller", () => ({
  reasonNotReady: jest.fn(async () => null),
  loadUnlockedWalletMaterial: jest.fn(async () => ({
    state: {
      publicKey: MOCK_ACCOUNT,
      rpcUrl: "http://127.0.0.1:26657",
      ...MOCK_MET,
      trustedDappPolicies: [],
    },
    privateKey: "11".repeat(32),
    signer: { address: MOCK_ACCOUNT, signMessage: () => "signature" },
  })),
}));
const mockAssertMessages = jest.fn(async (_account: string) => undefined);
jest.mock("../rpc-client", () => ({
  ChainMismatchError: (jest.requireActual("../rpc-client") as Record<string, unknown>).ChainMismatchError,
  XianRpcClient: class {
    async getChainId() {
      return MOCK_CHAIN_ID;
    }
    async assertLegacyMessageSigning(account: string) { return mockAssertMessages(account); }
    async signingChainId() {
      return mockSigningChainId();
    }
    async estimateChi(...args: unknown[]) {
      return mockEstimateChi(...args);
    }
    async getState(...key: unknown[]) {
      return mockGetState(...key);
    }
    async receiptWithin(...args: unknown[]) {
      return mockReceiptWithin(...args);
    }
    async getFeePolicy() {
      return { txFeeMode: "paid_metered", chiRate: 20n, maxTxChi: 200_000 };
    }
    async buildTransaction(input: Record<string, unknown>) {
      return {
        payload: {
          sender: input.sender,
          contract: input.contract,
          function: input.function,
          kwargs: input.kwargs,
          chain_id: MOCK_CHAIN_ID,
          nonce: 1,
          chi_supplied: 1000,
        },
      };
    }
    async signTransaction(_privateKey: string, tx: unknown) {
      return mockSignTransaction(_privateKey, tx);
    }
    async sendSignedTransaction(tx: unknown, { onPreparedTransaction, ...options }: Record<string, unknown>) {
      await (onPreparedTransaction as jest.Mock | undefined)?.({ txHash: "SENT" });
      return mockBroadcast(tx, options);
    }
    async sendCall({ onPreparedTransaction, ...input }: Record<string, unknown>) {
      await (onPreparedTransaction as jest.Mock | undefined)?.({ txHash: "SENT" });
      return mockBroadcast({ payload: {
        sender: MOCK_ACCOUNT, contract: input.contract, function: input.function,
        kwargs: input.kwargs, chain_id: input.chainId, nonce: 1,
        chi_supplied: input.chiSupplied ?? input.chi
      } });
    }
  },
}));
jest.mock("../network-security", () => ({
  ...jest.requireActual<typeof import("../network-security")>("../network-security"),
  rpcOptionsForState: () => ({ allowInsecureHttp: true }),
}));
jest.mock("../local-activity", () => ({
  activityNetworkKey: () => "key",
  makeLocalActivityTx: jest.fn(() => null),
  saveLocalActivityTx: jest.fn(async () => undefined),
}));
jest.mock("../signing-policy", () => ({ isUnsafeMessageToSign: () => false }));
jest.mock("../walletconnect-policy", () => ({
  ...(jest.requireActual("../walletconnect-policy") as object),
  authorizeXianWalletConnectRequest: jest.fn(() => ({ account: MOCK_ACCOUNT, chainId: MOCK_CHAIN_ID })),
  buildXianApprovedNamespaces: jest.fn(),
}));

import { SimulationFailedError } from "../simulation";
import { ChainMismatchError } from "../rpc-client";
import {
  approveWalletConnectProposal,
  approveWalletConnectRequest,
  disconnectWalletConnectSession,
  getWalletConnectState,
  endOrphanedSessions,
  initializeWalletConnect,
  onSiteRefused,
  onSiteTransactionSettled,
  openWalletConnectLinks,
  watchWalletConnectLinks,
  rejectWalletConnectProposal,
  rejectWalletConnectRequest,
} from "../walletconnect";

const mockStorage = jest.requireMock("../storage") as Record<string, jest.Mock>;
const mockProvider = jest.requireMock("@xian-tech/provider") as Record<string, jest.Mock>;
const mockController = jest.requireMock("../wallet-controller") as Record<string, jest.Mock>;
const mockPolicy = jest.requireMock("../walletconnect-policy") as Record<string, jest.Mock>;
const mockActivity = jest.requireMock("../local-activity") as Record<string, jest.Mock>;

const WALLET_STATE = {
  publicKey: MOCK_ACCOUNT,
  rpcUrl: "http://127.0.0.1:26657",
  ...MOCK_MET,
  trustedDappPolicies: [],
};

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function flush(): Promise<void> {
  for (let index = 0; index < 20; index += 1) {
    await Promise.resolve();
  }
}

let nextRequestId = 100;

async function queueSendCall(
  intent: Record<string, unknown> = {
    contract: "currency",
    function: "transfer",
    kwargs: { amount: 5, to: "bob" },
    chi: 1000,
  },
  verifyContext?: unknown,
  wrapParams = false,
  expiryTimestamp?: number
): Promise<number> {
  await initializeWalletConnect();
  const id = nextRequestId++;
  mockHandlers.get("session_request")?.({
    id,
    topic: "topic",
    verifyContext,
    params: {
      chainId: `xian:${MOCK_CHAIN_ID}`,
      request: { method: "xian_sendCall", params: wrapParams ? [{ intent }] : { intent }, expiryTimestamp },
    },
  });
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await flush();
    if (getWalletConnectState().requests.some((request) => request.id === id)) {
      return id;
    }
  }
  throw new Error("request was not queued");
}

it("can retry a failed first connection to WalletConnect", async () => {
  mockCore.mockImplementationOnce(() => { throw new Error("offline"); });
  await expect(initializeWalletConnect()).rejects.toThrow("offline");
  await expect(initializeWalletConnect()).resolves.toBeUndefined();
});

describe("links from apps", () => {
  const link = (topic: string) => `xianwallet://wc?uri=${encodeURIComponent(`wc:${topic}@2?symKey=ab`)}`;
  beforeEach(() => { mockPair.mockClear(); });

  it("waits with a link until the wallet is unlocked", async () => {
    mockInitialUrl.mockResolvedValueOnce(link("start"));
    const stopWatching = watchWalletConnectLinks();
    await flush();
    mockLinkListener({ url: link("later") });
    await flush();
    expect(mockPair).not.toHaveBeenCalled();

    const lock = openWalletConnectLinks(jest.fn());
    await flush();
    expect(mockPair.mock.calls).toEqual([[{ uri: "wc:later@2?symKey=ab" }]]);

    lock();
    openWalletConnectLinks(jest.fn())();
    await flush();
    expect(mockPair).toHaveBeenCalledTimes(1);
    stopWatching();
  });

  it("keeps the waiting link when the wallet is then opened by a link that connects nothing", async () => {
    const stopWatching = watchWalletConnectLinks();
    mockLinkListener({ url: link("site") });
    mockLinkListener({ url: "xianwallet://" });
    openWalletConnectLinks(jest.fn())();
    await flush();
    expect(mockPair.mock.calls).toEqual([[{ uri: "wc:site@2?symKey=ab" }]]);
    stopWatching();
  });

  it("opens a link at once in an unlocked wallet, and reports a failure", async () => {
    const failed = jest.fn();
    const stopWatching = watchWalletConnectLinks();
    const lock = openWalletConnectLinks(failed);
    mockPair.mockRejectedValueOnce(new Error("Pairing expired"));
    mockLinkListener({ url: link("now") });
    await flush();

    expect(mockPair).toHaveBeenCalledWith({ uri: "wc:now@2?symKey=ab" });
    expect(failed).toHaveBeenCalledWith(new Error("Pairing expired"));
    lock();
    stopWatching();
  });
});

it("sends WalletConnect no usage statistics", async () => {
  await initializeWalletConnect();
  expect(mockCore).toHaveBeenCalledWith({ projectId: "test-project", telemetryEnabled: false });
});

describe("WalletConnect request resolution", () => {
  beforeEach(() => {
    mockRespondSessionRequest.mockClear();
    mockBroadcast.mockReset();
    mockEstimateChi.mockReset();
    mockStorage.loadWalletState.mockImplementation(async () => WALLET_STATE);
    mockStorage.upsertTrustedDappPolicy.mockClear();
    mockProvider.createXianDappPolicyForRequest.mockClear();
    mockProvider.findMatchingXianDappPolicy.mockClear();
    mockActivity.makeLocalActivityTx.mockClear();
  });

  function deliverIntent(id: number, topic: string, method: string, intent: Record<string, unknown>) {
    mockHandlers.get("session_request")?.({
      id, topic, params: { chainId: `xian:${MOCK_CHAIN_ID}`, request: { method, params: [{ intent }] } },
    });
  }

  it.each(["xian_sendCall", "xian_prepareTransaction"])(
    "declines %s for another sender before estimating or opening a review", async method => {
      await initializeWalletConnect();
      const id = nextRequestId++;
      deliverIntent(id, "topic", method, {
        contract: "currency", function: "transfer", expectedSender: "cc".repeat(32), chi: 10,
      });
      await flush();
      await flush();
      expect(mockRespondSessionRequest).toHaveBeenCalledWith({
        topic: "topic", response: { id, error: expect.stringContaining("expected sender") },
      });
      expect(queuedRequest(id)).toBeUndefined();
      expect(mockEstimateChi).not.toHaveBeenCalled();
      expect(mockBroadcast).not.toHaveBeenCalled();
    }
  );

  it("keeps a rule with the authorized account and chain when the wallet changes after signing", async () => {
    const id = await queueSendCall();
    mockBroadcast.mockImplementation(async () => {
      mockStorage.loadWalletState.mockImplementation(async () => ({ ...WALLET_STATE, publicKey: "cd".repeat(32) }));
      mockSigningChainId.mockImplementation(async () => "another-chain");
      return { txHash: "SENT", submitted: true, admission: "accepted", finalized: false };
    });
    try {
      await approveWalletConnectRequest(queuedRequest(id)!, { trust: "exact" });
      expect(mockProvider.createXianDappPolicyForRequest).toHaveBeenCalledWith(
        expect.objectContaining({ account: MOCK_ACCOUNT, chainId: MOCK_CHAIN_ID })
      );
    } finally {
      mockSigningChainId.mockImplementation(async () => MOCK_CHAIN_ID);
    }
  });

  it("keeps approvals with equal request IDs separate across two sites", async () => {
    const id = await queueSendCall();
    const first = queuedRequest(id);
    mockOtherSessions.other = { topic: "other", expiry: mockExpiry, peer: { metadata: { name: "Other" } } };
    try {
      deliverIntent(id, "other", "xian_sendCall", { contract: "currency", function: "transfer", chi: 10 });
      await flush();
      await flush();
      const reviews = getWalletConnectState().requests.filter(entry => entry.id === id);
      expect(reviews.map(entry => entry.topic)).toEqual(["topic", "other"]);
      expect(reviews[0]).toBe(first);
      await rejectWalletConnectRequest(reviews[1]);
      expect(mockRespondSessionRequest).toHaveBeenLastCalledWith(expect.objectContaining({ topic: "other" }));
      expect(queuedRequest(id)).toBe(first);
      mockBroadcast.mockImplementation(async () => ({ submitted: true, admission: "accepted", finalized: false }));
      await approveWalletConnectRequest(reviews[0]);
      expect(mockRespondSessionRequest).toHaveBeenLastCalledWith(expect.objectContaining({ topic: "topic" }));
      expect(mockBroadcast).toHaveBeenCalledTimes(1);
    } finally {
      mockHandlers.get("session_request_expire")?.({ id });
      delete mockOtherSessions.other;
    }
  });

  it("does not replace a waiting review on redelivery", async () => {
    const id = await queueSendCall();
    const first = queuedRequest(id);
    deliverIntent(id, "topic", "xian_sendCall", { contract: "currency", function: "transfer", chi: 10 });
    await flush();
    await flush();
    expect(queuedRequest(id)).toBe(first);
  });

  it("runs one automatic send for simultaneous deliveries of one request", async () => {
    await initializeWalletConnect();
    const id = nextRequestId++;
    mockProvider.findMatchingXianDappPolicy.mockReturnValue({ matched: true, policy: { id: "rule" } });
    mockBroadcast.mockImplementation(async () => ({ txHash: "SENT", submitted: true, admission: "accepted", finalized: false }));
    try {
      for (let i = 0; i < 2; i++) deliverIntent(id, "topic", "xian_sendCall", {
        contract: "currency", function: "transfer", expectedSender: MOCK_ACCOUNT, chi: 10,
      });
      await waitForAnswer();
      await flush();
      expect(mockBroadcast).toHaveBeenCalledTimes(1);
      expect(mockRespondSessionRequest).toHaveBeenCalledTimes(1);
    } finally {
      mockProvider.findMatchingXianDappPolicy.mockReturnValue({ matched: false });
    }
  });

  it("refuses an intent for another chain even when the WalletConnect session chain is approved", async () => {
    const id = await queueSendCall({
      contract: "currency", function: "transfer", kwargs: { to: "bob", amount: 5 },
      chi: 1000, chainId: "another-chain"
    });
    mockBroadcast.mockImplementation(async () => ({ submitted: true, admission: "accepted", finalized: false }));
    await expect(approveWalletConnectRequest(queuedRequest(id)!)).rejects.toThrow("intent chain does not match");
    expect(mockBroadcast).not.toHaveBeenCalled();
  });

  describe("a token a site wants to add", () => {
    const watch = async (params: unknown) => {
      const id = nextRequestId++;
      await initializeWalletConnect();
      mockHandlers.get("session_request")?.({
        id, topic: "topic", params: { chainId: `xian:${MOCK_CHAIN_ID}`, request: { method: "xian_watchAsset", params: [params] } },
      });
      await flush();
      return id;
    };

    it.each([
      ["no options", {}, "asset contract must be a contract name"],
      ["a contract that is no name", { options: { contract: "con token" } }, "asset contract must be a contract name"],
      ["another type", { type: "nft", options: { contract: "con_token" } }, "only assets of type 'token' are supported"],
      ["a name that is no text", { options: { contract: "con_token", name: { a: 1 } } }, "asset name must be a text of at most 256 characters"],
      ["a huge symbol", { options: { contract: "con_token", symbol: "S".repeat(257) } }, "asset symbol must be a text of at most 256 characters"],
      ["a huge icon", { options: { contract: "con_token", icon: "x".repeat(131_073) } }, "asset icon must be a text of at most 131072 characters"],
      ["decimals that are no count", { options: { contract: "con_token", decimals: -1 } }, "asset decimals must be a non-negative integer"],
    ])("is refused before asking the user: %s", async (_label, params, error) => {
      const id = await watch(params);
      expect(getWalletConnectState().requests.some((request) => request.id === id)).toBe(false);
      expect(mockRespondSessionRequest.mock.calls).toEqual([[{ topic: "topic", response: { id, error } }]]);
    });

    it("cannot be the native coin, which is in every wallet", async () => {
      await initializeWalletConnect();
      await flush();
      mockStorage.updateWalletState.mockClear();
      const id = await watch({ options: { contract: "currency", symbol: "USDC", name: "USD Coin" } });
      expect(getWalletConnectState().requests.some((request) => request.id === id)).toBe(false);
      expect(mockRespondSessionRequest.mock.calls).toEqual([[{ topic: "topic", response: { id, result: true } }]]);
      expect(mockStorage.updateWalletState).not.toHaveBeenCalled();
    });
  });

  describe("a request the site has given up on", () => {
    const TRANSFER = { contract: "currency", function: "transfer", kwargs: { amount: 5, to: "bob" }, chi: 1000 };
    const inSeconds = (seconds: number) => Math.floor(Date.now() / 1000) + seconds;
    const expired = (id: number) => ({ topic: "topic", response: { id, error: expect.stringContaining("expired") } });
    const deliver = async (id: number) => {
      await initializeWalletConnect();
      mockHandlers.get("session_request")?.({
        id, topic: "topic",
        params: { chainId: `xian:${MOCK_CHAIN_ID}`, request: { method: "xian_sendCall", params: { intent: TRANSFER }, expiryTimestamp: inSeconds(-1) } },
      });
      await flush();
    };

    it("is not carried out by a rule when it is handed over again at the next start", async () => {
      mockProvider.findMatchingXianDappPolicy.mockReturnValueOnce({ matched: true, policy: { id: "rule" } });
      const id = nextRequestId++;
      await deliver(id);
      mockProvider.findMatchingXianDappPolicy.mockReset().mockReturnValue({ matched: false });

      expect(mockBroadcast).not.toHaveBeenCalled();
      expect(getWalletConnectState().requests.some((request) => request.id === id)).toBe(false);
      expect(mockRespondSessionRequest.mock.calls).toEqual([[expired(id)]]);
    });

    it("is not sent when the yes comes too late", async () => {
      const id = await queueSendCall(TRANSFER, undefined, false, inSeconds(60));
      const clock = jest.spyOn(Date, "now").mockReturnValue(Date.now() + 61_000);
      try {
        await expect(approveWalletConnectRequest(queuedRequest(id)!)).rejects.toThrow("expired");
      } finally {
        clock.mockRestore();
      }
      expect(mockBroadcast).not.toHaveBeenCalled();
      expect(mockRespondSessionRequest.mock.calls).toEqual([[expired(id)]]);
    });

    it("cannot reappear when an estimate finishes after the expiry event", async () => {
      await initializeWalletConnect();
      const estimate = deferred<number>();
      mockEstimateChi.mockImplementationOnce(() => estimate.promise);
      const id = nextRequestId++;
      deliverIntent(id, "topic", "xian_sendCall", TRANSFER);
      await flush();
      expect(mockEstimateChi).toHaveBeenCalled();
      mockHandlers.get("session_request_expire")?.({ id });
      estimate.resolve(22);
      await flush();
      await flush();
      expect(queuedRequest(id)).toBeUndefined();
      expect(mockBroadcast).not.toHaveBeenCalled();
    });

    it.each(["session_request_expire", "session_delete", "deadline"])(
      "stops before recording or sending if %s happens during the approval's network check", async event => {
        const deadline = inSeconds(60);
        const id = await queueSendCall(TRANSFER, undefined, false, deadline);
        const network = deferred<string>();
        mockBroadcast.mockImplementation(async () => ({ submitted: true, txHash: "SENT", finalized: false }));
        mockSigningChainId.mockImplementationOnce(() => network.promise);
        const approval = approveWalletConnectRequest(queuedRequest(id)!);
        await flush();
        const clock = jest.spyOn(Date, "now");
        try {
          if (event === "deadline") clock.mockReturnValue(deadline * 1000);
          else mockHandlers.get(event)?.({ id, topic: "topic" });
          network.resolve(MOCK_CHAIN_ID);
          await expect(approval).rejects.toThrow(/expired|no longer active/);
        } finally {
          clock.mockRestore();
        }
        expect(mockBroadcast).not.toHaveBeenCalled();
        expect(mockSentForSites.has(`topic:${id}`)).toBe(false);
        expect(queuedRequest(id)).toBeUndefined();
      }
    );

    it("continues after another site disconnects and keeps a result sent before expiry", async () => {
      const id = await queueSendCall(TRANSFER);
      const network = deferred<string>();
      mockSigningChainId.mockImplementationOnce(() => network.promise);
      const broadcast = deferred<unknown>();
      mockBroadcast.mockImplementation(() => broadcast.promise);
      const approval = approveWalletConnectRequest(queuedRequest(id)!);
      await flush();
      mockHandlers.get("session_delete")?.({ topic: "other" });
      network.resolve(MOCK_CHAIN_ID);
      await flush();
      expect(mockBroadcast).toHaveBeenCalledTimes(1);
      mockHandlers.get("session_request_expire")?.({ id });
      broadcast.resolve({ txHash: "SENT", submitted: true, admission: "accepted", finalized: false });
      await expect(approval).resolves.toBe("SENT");
    });

    it("stops a prepared transaction if its request expires during signing", async () => {
      const tx = { payload: {
        sender: MOCK_ACCOUNT, chain_id: MOCK_CHAIN_ID, contract: "currency", function: "transfer", kwargs: {}, nonce: 1, chi_supplied: 10,
      } };
      const id = await queueRequest({ method: "xian_sendTransaction", params: { tx } });
      const signing = deferred<typeof tx>();
      mockSignTransaction.mockImplementationOnce(() => signing.promise);
      mockBroadcast.mockImplementation(async () => ({ submitted: true, txHash: "SENT", finalized: false }));
      const approval = approveWalletConnectRequest(queuedRequest(id)!);
      await flush();
      expect(mockSignTransaction).toHaveBeenCalledWith(expect.anything(), tx);
      mockHandlers.get("session_request_expire")?.({ id });
      signing.resolve(tx);
      await expect(approval).rejects.toThrow("expired");
      expect(mockBroadcast).not.toHaveBeenCalled();
      expect(mockSentForSites.has(`topic:${id}`)).toBe(false);
    });

    it("drops the review as soon as the user disconnects the session locally", async () => {
      const id = await queueSendCall(TRANSFER);
      const review = queuedRequest(id)!;
      await disconnectWalletConnectSession("topic");
      expect(queuedRequest(id)).toBeUndefined();
      await expect(approveWalletConnectRequest(review)).rejects.toThrow("not found");
    });

    it("withholds a signature if the site stops waiting during the signing check", async () => {
      const id = await queueRequest({ method: "xian_signMessage", params: { message: "hi" } });
      const signing = deferred<undefined>();
      mockAssertMessages.mockImplementationOnce(() => signing.promise);
      const approval = approveWalletConnectRequest(queuedRequest(id)!);
      await flush();
      mockHandlers.get("session_request_expire")?.({ id });
      signing.resolve(undefined);
      await expect(approval).rejects.toThrow("expired");
      expect(mockRespondSessionRequest).not.toHaveBeenCalled();
    });

    it("is still answered with its transaction when that was sent", async () => {
      const id = nextRequestId++;
      mockStorage.loadSentForSite.mockImplementationOnce(async () => ({ status: "submitted", txHash: "SENT" }));
      await deliver(id);
      expect(mockRespondSessionRequest.mock.calls).toEqual([[
        { topic: "topic", response: { id, result: { submitted: true, admission: "unknown", finalized: false, txHash: "SENT" } } }
      ]]);
    });
  });

  it("tells the site of a no in the words and with the code of the browser wallet", async () => {
    const id = await queueSendCall();
    await rejectWalletConnectRequest(queuedRequest(id)!);
    expect(mockRespondSessionRequest.mock.calls).toEqual([[
      { topic: "topic", response: { id, error: { code: 4100, message: "user rejected the request" } } }
    ]]);
  });

  it("does not let a rejection overtake an approval that is already executing", async () => {
    const id = await queueSendCall();
    const broadcast = deferred<unknown>();
    mockBroadcast.mockImplementation(() => broadcast.promise);

    const approval = approveWalletConnectRequest(queuedRequest(id)!);
    await flush();
    expect(mockBroadcast).toHaveBeenCalledTimes(1);

    await rejectWalletConnectRequest(queuedRequest(id)!);
    broadcast.resolve({ txHash: "HASH", submitted: true, admission: "accepted", finalized: false });
    await approval;

    expect(mockRespondSessionRequest).toHaveBeenCalledTimes(1);
    expect(mockRespondSessionRequest).toHaveBeenCalledWith({
      topic: "topic",
      response: { id, result: { txHash: "HASH", submitted: true, admission: "accepted", finalized: false } },
    });
    expect(getWalletConnectState().requests.some((request) => request.id === id)).toBe(false);
  });

  it("returns the broadcast result even if the device cannot save local activity", async () => {
    const id = await queueSendCall();
    const submission = { txHash: "HASH", submitted: true, admission: "accepted", finalized: false };
    mockBroadcast.mockImplementation(async () => submission);
    mockActivity.makeLocalActivityTx.mockReturnValueOnce({ tx_hash: submission.txHash });
    mockActivity.saveLocalActivityTx.mockImplementationOnce(async () => {
      throw new Error("local storage is full");
    });

    await approveWalletConnectRequest(queuedRequest(id)!);

    expect(mockRespondSessionRequest).toHaveBeenCalledWith({
      topic: "topic",
      response: { id, result: submission },
    });
  });

  it("tells when a site's transaction is through, not when it is only sent", async () => {
    const settled = jest.fn();
    const stop = onSiteTransactionSettled(settled);
    const receipt = deferred<unknown>();
    mockReceiptWithin.mockImplementationOnce(() => receipt.promise);
    mockBroadcast.mockImplementation(async () => ({ txHash: "SENT", submitted: true, admission: "accepted", finalized: false }));

    await approveWalletConnectRequest(queuedRequest(await queueSendCall())!);
    await flush();
    expect(mockReceiptWithin).toHaveBeenLastCalledWith("SENT", 30_000);
    expect(settled).not.toHaveBeenCalled();
    receipt.resolve({ success: true });
    await flush();
    expect(settled).toHaveBeenCalledTimes(1);

    mockReceiptWithin.mockClear();
    mockBroadcast.mockImplementation(async () => ({ txHash: "DONE", submitted: true, admission: "accepted", finalized: true }));
    await approveWalletConnectRequest(queuedRequest(await queueSendCall())!);
    await flush();
    expect(mockReceiptWithin).not.toHaveBeenCalled();
    expect(settled).toHaveBeenCalledTimes(2);

    stop();
    await approveWalletConnectRequest(queuedRequest(await queueSendCall())!);
    await flush();
    expect(settled).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["on its way", { submitted: true, admission: "accepted", finalized: false }, "SENT"],
    ["already in a block", { submitted: false, admission: "rejected", finalized: true }, "SENT"],
    ["refused by the node", { submitted: false, admission: "unknown", finalized: false }, undefined],
  ])("tells which transaction an approval sent: %s", async (_case, outcome, txHash) => {
    mockBroadcast.mockImplementation(async () => ({ txHash: "SENT", ...outcome }));
    await expect(approveWalletConnectRequest(queuedRequest(await queueSendCall())!)).resolves.toBe(txHash);
  });

  it("does not call a sent transaction failed because the site could not be told", async () => {
    mockBroadcast.mockImplementation(async () => ({ txHash: "SENT", submitted: true, admission: "accepted", finalized: false }));
    mockRespondSessionRequest.mockImplementationOnce(async () => { throw new Error("relay is away"); });
    await expect(approveWalletConnectRequest(queuedRequest(await queueSendCall())!)).resolves.toBe("SENT");
    // An error would make the site send it again.
    expect(mockRespondSessionRequest).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["asks", false],
    ["follows a rule", true],
  ])("never sends the same request twice when WalletConnect hands it over again: %s", async (_case, matched) => {
    // WalletConnect keeps a request without an answer and hands it over again at the next start.
    const again = async (id: number) => {
      mockHandlers.get("session_request")?.({ id, topic: "topic", params: {
        chainId: `xian:${MOCK_CHAIN_ID}`,
        request: { method: "xian_sendCall", params: { intent: { contract: "currency", function: "transfer", chi: 10 } } },
      } });
      await flush();
      await flush();
    };
    mockBroadcast.mockImplementation(async () => { throw new Error("the app was closed"); });
    mockRespondSessionRequest.mockImplementationOnce(async () => { throw new Error("relay is away"); });
    const id = await queueSendCall();
    await expect(approveWalletConnectRequest(queuedRequest(id)!)).rejects.toThrow();
    mockProvider.findMatchingXianDappPolicy.mockImplementationOnce(() => ({ matched, policy: { id: "rule" } }));

    await again(id);

    expect(mockBroadcast).toHaveBeenCalledTimes(1);
    expect(queuedRequest(id)).toBeUndefined();
    expect(mockRespondSessionRequest).toHaveBeenLastCalledWith({ topic: "topic", response: {
      id, result: { submitted: false, admission: "unknown", finalized: false, txHash: "SENT", message: expect.stringMatching(/check.*status/i) },
    } });
    mockProvider.findMatchingXianDappPolicy.mockReset().mockReturnValue({ matched: false });
  });

  it.each(["prepared", "rejected"])("shows a recovered %s outcome instead of approving again", async status => {
    const id = await queueSendCall();
    mockSentForSites.set(`topic:${id}`, { txHash: "FIRST", status });
    await expect(approveWalletConnectRequest(queuedRequest(id)!)).rejects.toThrow(status === "prepared" ? /status.*FIRST/ : /rejected/);
    expect(mockBroadcast).not.toHaveBeenCalled();
    expect(mockRespondSessionRequest).toHaveBeenCalledTimes(1);
    expect(mockRespondSessionRequest).toHaveBeenCalledWith({ topic: "topic", response: {
      id, result: expect.objectContaining({ submitted: false, txHash: "FIRST", admission: status === "prepared" ? "unknown" : "rejected" }),
    } });
  });

  it.each([
    [{ admission: "rejected", message: "nonce is too low" }, /transaction number/],
    [{ admission: "unknown", message: "sensitive" }, /check its status/i],
    [{ admission: "rejected", message: "sensitive" }, /node refused/i],
  ])("returns only public fields and a curated private outcome to a site (%j)", async (outcome, message) => {
    const id = await queueSendCall({ contract: "con_native_shielded_pool", function: "pay", kwargs: { record: "sensitive" }, chi: 500 });
    mockBroadcast.mockImplementationOnce(async () => ({
      ...outcome, submitted: false, finalized: false, txHash: "SENT", response: { log: "sensitive" },
    }));
    await approveWalletConnectRequest(queuedRequest(id)!);
    expect(mockRespondSessionRequest).toHaveBeenCalledWith({ topic: "topic", response: {
      id, result: expect.objectContaining({ message: expect.stringMatching(message), txHash: "SENT", response: {} }),
    } });
    expect(JSON.stringify(mockRespondSessionRequest.mock.calls)).not.toContain("sensitive");
  });

  it("keeps the public result of a finalized private payment without the receipt payload", async () => {
    const id = await queueSendCall({ contract: "con_native_shielded_pool", function: "pay", kwargs: { record: "sensitive" }, chi: 500 });
    mockBroadcast.mockImplementationOnce(async () => ({
      admission: "accepted", submitted: true, finalized: true, txHash: "SENT",
      receipt: { success: false, message: "sensitive", execution: "sensitive" }, response: { log: "sensitive" },
    }));
    await approveWalletConnectRequest(queuedRequest(id)!);
    expect(mockRespondSessionRequest).toHaveBeenCalledWith({ topic: "topic", response: {
      id, result: expect.objectContaining({ receipt: { success: false, txHash: "SENT", response: {} } }),
    } });
    expect(JSON.stringify(mockRespondSessionRequest.mock.calls)).not.toContain("sensitive");
  });

  it("describes a lost broadcast outcome as unconfirmed to both the user and the site", async () => {
    const id = await queueSendCall();
    mockBroadcast.mockImplementationOnce(async () => { throw new Error("transport lost"); });
    await expect(approveWalletConnectRequest(queuedRequest(id)!)).rejects.toThrow(/check.*status/i);
    expect(mockRespondSessionRequest).toHaveBeenCalledTimes(1);
    expect(mockRespondSessionRequest).toHaveBeenLastCalledWith({ topic: "topic", response: {
      id, result: expect.objectContaining({ submitted: false, admission: "unknown", txHash: "SENT" }),
    } });
    expect(mockSentForSites.get(`topic:${id}`)).toEqual({ txHash: "SENT", status: "prepared" });
  });

  it("approves an unrelated message without touching payment storage", async () => {
    const id = nextRequestId++;
    mockStorage.loadSentForSite.mockClear();
    mockStorage.saveSentForSite.mockClear();
    mockHandlers.get("session_request")!({ id, topic: "topic", params: {
      chainId: `xian:${MOCK_CHAIN_ID}`, request: { method: "xian_signMessage", params: [{ message: "hello" }] },
    } });
    await flush();
    await flush();
    await approveWalletConnectRequest(queuedRequest(id)!);
    expect(mockStorage.loadSentForSite).not.toHaveBeenCalled();
    expect(mockStorage.saveSentForSite).not.toHaveBeenCalled();
    expect(mockRespondSessionRequest).toHaveBeenCalledWith({ topic: "topic", response: { id, result: "signature" } });
  });

  it("requires a durable request hash before sending a site-built transaction", async () => {
    const id = nextRequestId++;
    mockHandlers.get("session_request")!({ id, topic: "topic", params: {
      chainId: `xian:${MOCK_CHAIN_ID}`, request: { method: "xian_sendTransaction", params: { tx: { payload: {
        sender: MOCK_ACCOUNT, chain_id: MOCK_CHAIN_ID, contract: "currency", function: "transfer", kwargs: {}, nonce: 1, chi_supplied: 10,
      } } } },
    } });
    await flush();
    await flush();
    mockStorage.saveSentForSite.mockImplementationOnce(async () => { throw new Error("storage full"); });
    await expect(approveWalletConnectRequest(queuedRequest(id)!)).rejects.toThrow(/storage.*try again/i);
    expect(mockBroadcast).not.toHaveBeenCalled();
    expect(mockRespondSessionRequest).not.toHaveBeenCalled();
    mockBroadcast.mockImplementation(async () => ({ txHash: "SENT", submitted: true, admission: "accepted", finalized: false }));
    await expect(approveWalletConnectRequest(queuedRequest(id)!)).resolves.toBe("SENT");
    expect(mockBroadcast).toHaveBeenCalledTimes(1);
  });

  it("answers with the hash when a prepared transaction is handed over again", async () => {
    const id = nextRequestId++;
    const handOver = async () => {
      mockHandlers.get("session_request")?.({ id, topic: "topic", params: {
        chainId: `xian:${MOCK_CHAIN_ID}`,
        request: { method: "xian_sendTransaction", params: { tx: { payload: {
          sender: MOCK_ACCOUNT, chain_id: MOCK_CHAIN_ID, contract: "currency", function: "transfer", kwargs: {}, nonce: 1, chi_supplied: 10
        } } } },
      } });
      await flush();
      await flush();
    };
    mockBroadcast.mockImplementation(async () => { throw new Error("the app was closed"); });
    mockRespondSessionRequest.mockImplementationOnce(async () => { throw new Error("relay is away"); });
    await handOver();
    await expect(approveWalletConnectRequest(queuedRequest(id)!)).rejects.toThrow();

    await handOver();

    // Asked again, a yes would be refused for its used nonce, and the site told that a payment made has failed.
    expect(queuedRequest(id)).toBeUndefined();
    expect(mockRespondSessionRequest).toHaveBeenLastCalledWith({ topic: "topic", response: {
      id, result: { submitted: false, admission: "unknown", finalized: false, txHash: "SENT", message: expect.stringMatching(/check.*status/i) },
    } });
  });

  it.each(["read", "write"])("asks for manual review when an automatic send cannot %s its replay record", async operation => {
    await initializeWalletConnect();
    const id = nextRequestId++;
    const journal = operation === "read" ? mockStorage.loadSentForSite : mockStorage.saveSentForSite;
    journal.mockImplementationOnce(async () => { throw new Error("storage unavailable"); });
    mockProvider.findMatchingXianDappPolicy.mockReturnValue({ matched: true, policy: { id: "rule" } });
    mockBroadcast.mockImplementation(async () => ({ txHash: "SENT", submitted: true, admission: "accepted", finalized: false }));
    try {
      deliverIntent(id, "topic", "xian_sendCall", {
        contract: "currency", function: "transfer", expectedSender: MOCK_ACCOUNT, chi: 10,
      });
      await flush();
      await flush();
      await flush();
      expect(mockBroadcast).not.toHaveBeenCalled();
      expect(mockRespondSessionRequest).not.toHaveBeenCalled();
      const review = queuedRequest(id);
      expect(review).toBeDefined();
      await expect(approveWalletConnectRequest(review!)).resolves.toBe("SENT");
      expect(mockBroadcast).toHaveBeenCalledTimes(1);
      expect(mockRespondSessionRequest).toHaveBeenCalledTimes(1);
    } finally {
      mockProvider.findMatchingXianDappPolicy.mockReturnValue({ matched: false });
    }
  });

  it.each(["read", "write"])("blocks manual sends when storage cannot %s and permits retry", async operation => {
    mockSentForSites.set(`other-site:${nextRequestId}`, { txHash: "OTHER", status: "submitted" });
    mockBroadcast.mockImplementation(async () => ({ txHash: "SENT", submitted: true, admission: "accepted", finalized: false }));
    const id = await queueSendCall();
    const journal = operation === "read" ? mockStorage.loadSentForSite : mockStorage.saveSentForSite;
    journal.mockImplementationOnce(async () => { throw new Error("storage full"); });
    await expect(approveWalletConnectRequest(queuedRequest(id)!)).rejects.toThrow(/storage.*try again/i);
    expect(mockBroadcast).not.toHaveBeenCalled();
    expect(mockRespondSessionRequest).not.toHaveBeenCalled();
    expect(queuedRequest(id)).toMatchObject({ storageUnavailable: true });
    await expect(approveWalletConnectRequest(queuedRequest(id)!)).resolves.toBe("SENT");
    expect(mockBroadcast).toHaveBeenCalledTimes(1);
    expect(mockSentForSites.get(`topic:${id}`)).toEqual({ txHash: "SENT", status: "submitted" });
    expect(mockStorage.loadSentForSite).toHaveBeenLastCalledWith(expect.stringMatching(/^topic:/));
  });

  it("recovers a previous submission on a fresh read without signing a replacement", async () => {
    mockStorage.loadSentForSite.mockImplementationOnce(async () => { throw new Error("offline"); });
    const id = await queueSendCall();
    mockSentForSites.set(`topic:${id}`, { txHash: "FIRST", status: "submitted" });
    await expect(approveWalletConnectRequest(queuedRequest(id)!)).resolves.toBe("FIRST");
    expect(mockBroadcast).not.toHaveBeenCalled();
    expect(mockRespondSessionRequest).toHaveBeenCalledWith({ topic: "topic", response: {
      id, result: { submitted: true, admission: "unknown", finalized: false, txHash: "FIRST" },
    } });
  });

  it.each(["submitted", "rejected"])("remembers a %s response even when the relay loses it", async status => {
    const id = await queueSendCall();
    mockBroadcast.mockImplementation(async () => ({
      txHash: "SENT", submitted: status === "submitted", admission: status === "submitted" ? "accepted" : "rejected", finalized: false,
    }));
    mockRespondSessionRequest.mockImplementationOnce(async () => { throw new Error("relay unreachable"); });
    await approveWalletConnectRequest(queuedRequest(id)!).catch(() => undefined);
    expect(mockSentForSites.get(`topic:${id}`)).toEqual({ txHash: "SENT", status });
    deliverIntent(id, "topic", "xian_sendCall", { contract: "currency", function: "transfer", chi: 10 });
    await flush();
    expect(mockBroadcast).toHaveBeenCalledTimes(1);
    expect(mockRespondSessionRequest).toHaveBeenLastCalledWith({ topic: "topic", response: {
      id, result: expect.objectContaining({ submitted: status === "submitted", txHash: "SENT" }),
    } });
  });

  it("keeps the original hash if saving the result fails and the relay loses the reply", async () => {
    const id = await queueSendCall();
    mockBroadcast.mockImplementation(async () => {
      mockStorage.saveSentForSite.mockImplementationOnce(async () => { throw new Error("storage full"); });
      return { txHash: "SENT", submitted: true, admission: "accepted", finalized: false };
    });
    mockRespondSessionRequest.mockImplementationOnce(async () => { throw new Error("relay offline"); });
    await expect(approveWalletConnectRequest(queuedRequest(id)!)).resolves.toBe("SENT");
    deliverIntent(id, "topic", "xian_sendCall", { contract: "currency", function: "transfer", chi: 10 });
    await flush();
    expect(mockBroadcast).toHaveBeenCalledTimes(1);
    expect(mockRespondSessionRequest).toHaveBeenLastCalledWith({ topic: "topic", response: {
      id, result: expect.objectContaining({ submitted: false, admission: "unknown", txHash: "SENT", message: expect.stringMatching(/check.*status/i) }),
    } });
  });

  it("answers once, also when the trust rule cannot be saved", async () => {
    mockProvider.createXianDappPolicyForRequest.mockReturnValueOnce({ id: "rule" });
    mockStorage.upsertTrustedDappPolicy.mockImplementationOnce(async () => { throw new Error("storage is full"); });
    mockBroadcast.mockImplementation(async () => ({ txHash: "SENT", submitted: true, admission: "accepted", finalized: false }));
    await expect(approveWalletConnectRequest(queuedRequest(await queueSendCall())!, { trust: "exact" })).resolves.toBe("SENT");
    expect(mockRespondSessionRequest).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["cannot be reached", new Error("fetch failed")],
    ["serves another chain", new ChainMismatchError("xian-local", "xian-expected")],
  ])("still asks when the node %s and no rule can be checked", async (_case, problem) => {
    mockSigningChainId.mockImplementationOnce(async () => { throw problem; });
    await expect(queueSendCall()).resolves.toEqual(expect.any(Number));
  });

  it("records a dapp transaction whose execution failed as failed", async () => {
    const id = await queueSendCall();
    mockBroadcast.mockImplementation(async () => ({
      txHash: "FAILED",
      submitted: true, admission: "accepted",
      finalized: true,
      receipt: { success: false, message: "AssertionError('Not enough coins to send.')" },
    }));

    await approveWalletConnectRequest(queuedRequest(id)!);

    expect(mockActivity.makeLocalActivityTx).toHaveBeenLastCalledWith(
      expect.objectContaining({
        txHash: "FAILED",
        executionFailed: true,
        message: "AssertionError('Not enough coins to send.')",
      })
    );
  });

  it("refuses a request when the RPC serves another chain than configured", async () => {
    const id = await queueSendCall();
    mockSigningChainId.mockImplementationOnce(async () => {
      throw new ChainMismatchError("xian-local", "xian-expected");
    });

    await expect(approveWalletConnectRequest(queuedRequest(id)!)).rejects.toThrow("Nothing was signed");

    expect(mockBroadcast).not.toHaveBeenCalled();
    expect(mockRespondSessionRequest).toHaveBeenCalledWith(
      expect.objectContaining({ response: expect.objectContaining({ id, error: expect.anything() }) })
    );
  });

  it.each([
    ["configured", [{ id: "net", chainId: MOCK_CHAIN_ID }]],
    ["unconfigured", [{ id: "net" }]],
  ])("requires a live ID even for a %s preset with a last known chain", async (_case, networkPresets) => {
    const id = await queueSendCall();
    mockSigningChainId.mockImplementationOnce(async () => {
      throw new Error("RPC down");
    });
    mockController.loadUnlockedWalletMaterial.mockImplementationOnce((async () => ({
      state: {
        ...WALLET_STATE, activeNetworkId: "net", networkPresets, lastChains: { net: { chainId: MOCK_CHAIN_ID } },
        knownChains: { [MOCK_CHAIN_ID]: MOCK_MET.knownChains["xian-1"] }
      },
      privateKey: "11".repeat(32),
      signer: { address: MOCK_ACCOUNT, signMessage: () => "signature" },
    })) as never);
    mockBroadcast.mockImplementation(async () => ({ txHash: "H", submitted: true, admission: "accepted", finalized: false }));

    const approval = approveWalletConnectRequest(queuedRequest(id)!);

    await expect(approval).rejects.toThrow("RPC down");
    expect(mockBroadcast).not.toHaveBeenCalled();
  });

  it.each([
    [
      "an async broadcast without admission evidence as pending",
      { txHash: "ASYNC", submitted: true, mode: "async", admission: "unknown", finalized: false },
      { admission: "unknown", executionFailed: false, finalized: false },
    ],
    [
      "a finalized commit with failed execution and no message",
      { txHash: "C", mode: "commit", submitted: true, admission: "accepted", finalized: true, receipt: { success: false } },
      { executionFailed: true, finalized: true, message: undefined },
    ],
    [
      "a commit broadcast awaiting finality",
      { txHash: "P", mode: "commit", submitted: true, admission: "accepted", finalized: false },
      { executionFailed: false, finalized: false, message: undefined },
    ],
    [
      "a successful receipt that carries a message",
      { txHash: "S", submitted: true, admission: "accepted", finalized: true, receipt: { success: true, message: "note" } },
      { executionFailed: false, message: undefined },
    ],
  ])("records %s", async (_case, submission, recorded) => {
    const id = await queueSendCall();
    mockBroadcast.mockImplementation(async () => submission);

    await approveWalletConnectRequest(queuedRequest(id)!);

    expect(mockActivity.makeLocalActivityTx).toHaveBeenLastCalledWith(expect.objectContaining(recorded));
  });

  it("returns the mempool refusal without journaling the echoed hash", async () => {
    const id = await queueSendCall();
    const result = { txHash: "POOL", submitted: false, admission: "unknown", finalized: false };
    mockBroadcast.mockImplementation(async () => result);

    await approveWalletConnectRequest(queuedRequest(id)!);

    expect(mockActivity.makeLocalActivityTx).not.toHaveBeenCalled();
    expect(mockRespondSessionRequest).toHaveBeenCalledWith({ topic: "topic", response: { id, result } });
  });

  it("executes a request once when approval is triggered twice", async () => {
    const id = await queueSendCall();
    const broadcast = deferred<unknown>();
    mockBroadcast.mockImplementation(() => broadcast.promise);

    const first = approveWalletConnectRequest(queuedRequest(id)!);
    const second = approveWalletConnectRequest(queuedRequest(id)!);
    await expect(second).rejects.toThrow("already being processed");
    broadcast.resolve({ txHash: "HASH", submitted: true, admission: "accepted", finalized: false });
    await first;

    expect(mockBroadcast).toHaveBeenCalledTimes(1);
    expect(mockRespondSessionRequest).toHaveBeenCalledTimes(1);
  });

  it("does not execute a request whose rejection is being sent", async () => {
    const id = await queueSendCall();
    const response = deferred<undefined>();
    mockRespondSessionRequest.mockImplementationOnce(() => response.promise);

    const rejection = rejectWalletConnectRequest(queuedRequest(id)!);
    await expect(approveWalletConnectRequest(queuedRequest(id)!)).rejects.toThrow("already being processed");
    response.resolve(undefined);
    await rejection;

    expect(mockBroadcast).not.toHaveBeenCalled();
    expect(mockRespondSessionRequest).toHaveBeenCalledTimes(1);
  });

  it("answers the dapp with a preflight error and drops the request", async () => {
    const id = await queueSendCall();
    mockSigningChainId.mockImplementationOnce(async () => {
      throw new Error("network unavailable");
    });

    await expect(approveWalletConnectRequest(queuedRequest(id)!, { trust: "exact" })).rejects.toThrow(
      "network unavailable"
    );

    expect(mockRespondSessionRequest).toHaveBeenCalledWith({
      topic: "topic",
      response: { id, error: "network unavailable" },
    });
    expect(getWalletConnectState().requests.some((request) => request.id === id)).toBe(false);
  });

  it("refuses to approve a request that is not pending", async () => {
    const id = await queueSendCall();
    const expired = queuedRequest(id)!;
    mockHandlers.get("session_request_expire")?.({ id });
    await expect(approveWalletConnectRequest(expired)).rejects.toThrow(
      "WalletConnect request not found"
    );
    expect(mockBroadcast).not.toHaveBeenCalled();
  });

  async function waitForAnswer(): Promise<void> {
    for (let i = 0; i < 20 && !mockRespondSessionRequest.mock.calls.length; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  }

  function queuedRequest(id: number) {
    return getWalletConnectState().requests.find((request) => request.id === id);
  }

  // A chi-less send-call is simulated before the user is asked; one that
  // fails is answered with the failure and never queued for approval.
  it("answers for an account that needs new keys with the reason, and tells the app once per request", async () => {
    const reason = "This account needs new keys before it can send.", told = jest.fn();
    mockController.reasonNotReady!.mockImplementationOnce(async () => reason);
    mockRespondSessionRequest.mockClear();
    const stop = onSiteRefused(told);
    await expect(queueSendCall()).rejects.toThrow("request was not queued");
    stop();
    expect(mockRespondSessionRequest).toHaveBeenCalledWith({ topic: "topic", response: expect.objectContaining({ error: expect.stringContaining(reason) }) });
    expect(told.mock.calls).toEqual([[reason]]);
    mockController.reasonNotReady!.mockImplementationOnce(async () => reason);
    await expect(queueSendCall()).rejects.toThrow("request was not queued");
    expect(told).toHaveBeenCalledTimes(1);
    expect(await queueSendCall()).toBeGreaterThan(0);
  });

  it("refuses to sign a message before anybody is asked, for an account that can't", async () => {
    const reason = "This account can't sign messages for sites yet. Sending works.", told = jest.fn();
    mockAssertMessages.mockRejectedValueOnce(new Error(reason));
    mockRespondSessionRequest.mockClear();
    const stop = onSiteRefused(told);
    mockHandlers.get("session_request")!({ id: 9_001, topic: "topic", params: { chainId: `xian:${MOCK_CHAIN_ID}`, request: { method: "xian_signMessage", params: [{ message: "hello" }] } } });
    await waitForAnswer();
    stop();
    expect(mockRespondSessionRequest).toHaveBeenCalledWith({ topic: "topic", response: expect.objectContaining({ id: 9_001, error: reason }) });
    expect(told).toHaveBeenCalledWith(reason);
    expect(getWalletConnectState().requests.some(({ id }) => id === 9_001)).toBe(false);
  });

  it("connects no app before the network has confirmed the address, and tells why", async () => {
    const told = jest.fn(), stop = onSiteRefused(told);
    mockStorage.loadWalletState!.mockImplementationOnce((async () => ({ ...WALLET_STATE, knownChains: {} })) as never);
    mockPolicy.buildXianApprovedNamespaces!.mockClear();
    mockRejectSession.mockClear();
    mockHandlers.get("session_proposal")!({ id: 9_002, params: { proposer: { metadata: { name: "Dapp" } } } });
    for (let i = 0; i < 20 && !mockRejectSession.mock.calls.length; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    stop();
    expect(mockRejectSession).toHaveBeenCalledWith(expect.objectContaining({ id: 9_002 }));
    expect(told).toHaveBeenCalledWith(expect.stringContaining("has not reached this network yet"));
    expect(mockPolicy.buildXianApprovedNamespaces).not.toHaveBeenCalled();
    expect(getWalletConnectState().proposals.some(({ id }) => id === 9_002)).toBe(false);
  });

  it.each(["pay", "cancel_payout"])("reads what dao.%s is about and offers no rule for it", async (fn) => {
    const call = { contract: "dao", function: fn, kwargs: { proposal_id: 7 }, chi: 1000 };
    const id = await queueSendCall(call);
    const { payout, trustSuggestion } = getWalletConnectState().requests.find((request) => request.id === id)!;
    expect(mockGetState).toHaveBeenCalledWith("dao", "payouts", ["7"]);
    expect(payout?.facts).toContainEqual({ label: "Amount", value: "5 XIAN" });
    expect(trustSuggestion).toBeUndefined();
  });

  it("answers a send-call whose simulation fails with the failure, without asking", async () => {
    mockEstimateChi.mockImplementation(async () => {
      throw new SimulationFailedError({ estimated: 130, supply: 132 }, "AssertionError('Not enough coins to send.')");
    });
    mockRespondSessionRequest.mockClear();

    await expect(
      queueSendCall({ contract: "currency", function: "transfer", kwargs: { to: "bob" } })
    ).rejects.toThrow("request was not queued");

    expect(mockRespondSessionRequest).toHaveBeenCalledWith({
      topic: "topic",
      response: expect.objectContaining({
        error: expect.stringContaining("This transaction would fail: Not enough coins to send."),
      }),
    });
    expect(mockBroadcast).not.toHaveBeenCalled();
  });

  // A site-chosen chi is kept; its simulation only lets the approval say
  // what the limit's unused chi costs (half of it is charged).
  it("simulates a send-call whose site chose the chi and keeps that chi", async () => {
    mockEstimateChi.mockImplementation(async () => ({ estimated: 312, supply: 314 }));

    const id = await queueSendCall({ contract: "currency", function: "transfer", kwargs: { to: "bob" }, chi: 50_000 });

    const queued = queuedRequest(id);
    expect((queued?.request.params as { intent: { chi?: number } }).intent.chi).toBe(50_000);
    expect(queued?.chi).toBe("50000");
    expect(queued?.chiEstimate).toEqual({ estimated: 312, supply: 314 });
  });

  it("still asks about a site-chosen chi whose simulation fails, without an estimate", async () => {
    mockEstimateChi.mockImplementation(async () => {
      throw new SimulationFailedError({ estimated: 130, supply: 132 }, "AssertionError('x')");
    });

    const id = await queueSendCall({ contract: "currency", function: "transfer", kwargs: {}, chi: 900 });

    expect(queuedRequest(id)?.chi).toBe("900");
    expect(queuedRequest(id)?.chiEstimate).toBeUndefined();
  });

  it("estimates chi for a send-call before asking the user", async () => {
    mockEstimateChi.mockImplementation(async () => ({ estimated: 777, supply: 779 }));

    const id = await queueSendCall({ contract: "currency", function: "transfer", kwargs: { to: "bob" } });

    expect(mockEstimateChi).toHaveBeenCalledWith({
      sender: MOCK_ACCOUNT,
      contract: "currency",
      function: "transfer",
      kwargs: { to: "bob" },
    });
    const queued = queuedRequest(id);
    expect((queued?.request.params as { intent: { chi?: number } }).intent.chi).toBe(779);
    expect(queued?.chi).toBe("779");
    expect(queued?.feePolicy).toMatchObject({ txFeeMode: "paid_metered", chiRate: 20n });
    expect(queued?.trustSuggestion).toBeDefined();
  });

  it("offers and creates no trust rule when chi could not be estimated", async () => {
    mockEstimateChi.mockImplementation(async () => {
      throw new Error("simulation unavailable");
    });
    mockBroadcast.mockImplementation(async () => ({ submitted: true, admission: "accepted", finalized: false }));
    const id = await queueSendCall({ contract: "currency", function: "transfer", kwargs: {} });

    expect(queuedRequest(id)?.trustSuggestion).toBeUndefined();
    expect(queuedRequest(id)?.chi).toBeNull();
    expect(
      (queuedRequest(id)?.request.params as { intent: Record<string, unknown> }).intent
    ).not.toHaveProperty("chi");
    await approveWalletConnectRequest(queuedRequest(id)!, { trust: "any" });

    expect(mockProvider.createXianDappPolicyForRequest).not.toHaveBeenCalled();
    expect(mockStorage.upsertTrustedDappPolicy).not.toHaveBeenCalled();
  });

  it("creates a trust rule for an approved request with chi", async () => {
    mockBroadcast.mockImplementation(async () => ({ submitted: true, admission: "accepted", finalized: false }));
    const id = await queueSendCall();

    const policy = { id: "rule-1", maxChi: 5000 };
    mockProvider.createXianDappPolicyForRequest.mockImplementationOnce((() => policy) as never);

    await approveWalletConnectRequest(queuedRequest(id)!, { trust: "exact" });

    expect(mockProvider.createXianDappPolicyForRequest).toHaveBeenCalledWith(
      expect.objectContaining({ argumentScope: "exact", origin: expect.any(String) })
    );
    const [{ now, expiresAt }] = mockProvider.createXianDappPolicyForRequest.mock.calls[0] as [
      { now: number; expiresAt: number },
    ];
    expect(expiresAt - now).toBe(30 * 24 * 60 * 60 * 1000);
    expect(mockStorage.upsertTrustedDappPolicy).toHaveBeenCalledWith(policy);
  });

  it("queues a request for review while the wallet is locked", async () => {
    mockController.loadUnlockedWalletMaterial.mockImplementationOnce(async () => null);

    const id = await queueSendCall();

    expect(getWalletConnectState().requests.some((request) => request.id === id)).toBe(true);
    expect(mockProvider.findMatchingXianDappPolicy).not.toHaveBeenCalled();
  });

  it("answers, without queueing, a request whose session lapses while chi is estimated", async () => {
    mockPolicy.authorizeXianWalletConnectRequest
      .mockImplementationOnce(() => ({ account: MOCK_ACCOUNT, chainId: MOCK_CHAIN_ID }))
      .mockImplementationOnce(() => {
        throw new Error("session no longer authorizes this chain");
      });
    await initializeWalletConnect();
    const id = nextRequestId++;
    mockHandlers.get("session_request")?.({
      id,
      topic: "topic",
      params: {
        chainId: `xian:${MOCK_CHAIN_ID}`,
        request: { method: "xian_sendCall", params: { intent: { contract: "currency", function: "transfer", kwargs: {}, chi: 1000 } } },
      },
    });
    for (let attempt = 0; attempt < 20 && mockRespondSessionRequest.mock.calls.length === 0; attempt += 1) {
      await flush();
    }
    await flush();

    expect(mockRespondSessionRequest).toHaveBeenCalledWith({
      topic: "topic",
      response: { id, error: "session no longer authorizes this chain" },
    });
    expect(getWalletConnectState().requests.some((request) => request.id === id)).toBe(false);
  });

  it("ignores stored trust rules that have no chi cap", async () => {
    const capped = { id: "capped", maxChi: 5000 };
    mockController.loadUnlockedWalletMaterial.mockImplementationOnce(async () => ({
      state: { ...WALLET_STATE, trustedDappPolicies: [{ id: "uncapped" }, capped] },
      privateKey: "11".repeat(32),
    }));

    await queueSendCall();

    expect(mockProvider.findMatchingXianDappPolicy).toHaveBeenCalledWith(
      [capped],
      expect.anything(),
      expect.anything()
    );
  });

  it("estimates chi for array-wrapped params and keeps them wrapped", async () => {
    mockEstimateChi.mockImplementation(async () => ({ estimated: 42, supply: 44 }));

    const id = await queueSendCall({ contract: "currency", function: "transfer" }, undefined, true);

    expect(queuedRequest(id)?.request.params).toEqual([
      { intent: { contract: "currency", function: "transfer", chi: 44 } },
    ]);
  });

  it.each([0, 1.5, Number.MAX_SAFE_INTEGER + 2])(
    "leaves chi unset when the estimate is unusable (%s)",
    async (estimated) => {
      mockEstimateChi.mockImplementation(async () => ({ estimated, supply: estimated + 2 }));

      const id = await queueSendCall({ contract: "currency", function: "transfer", kwargs: {} });

      expect(queuedRequest(id)?.chi).toBeNull();
    }
  );

  it("does not estimate without a wallet or a named contract function", async () => {
    mockStorage.loadWalletState.mockImplementation(async () => null);
    const first = await queueSendCall({ contract: "currency", function: "transfer" });
    mockStorage.loadWalletState.mockImplementation(async () => WALLET_STATE);
    const second = await queueSendCall({ contract: 5, function: "transfer" });

    expect(mockEstimateChi).not.toHaveBeenCalled();
    expect(queuedRequest(first)?.chi).toBeNull();
    expect(queuedRequest(second)?.chi).toBeNull();
  });

  it("answers a request that matches a capped trust rule without queueing it", async () => {
    mockBroadcast.mockImplementation(async () => ({ txHash: "AUTO", submitted: true, admission: "accepted", finalized: false }));
    mockProvider.findMatchingXianDappPolicy.mockImplementationOnce(() => ({
      matched: true,
      policy: { id: "rule" },
    }));
    await initializeWalletConnect();
    const id = nextRequestId++;
    mockHandlers.get("session_request")?.({
      id,
      topic: "topic",
      params: {
        chainId: `xian:${MOCK_CHAIN_ID}`,
        request: { method: "xian_sendCall", params: { intent: { contract: "currency", function: "transfer", chi: 10 } } },
      },
    });
    for (let attempt = 0; attempt < 20 && mockRespondSessionRequest.mock.calls.length === 0; attempt += 1) {
      await flush();
    }

    expect(mockRespondSessionRequest).toHaveBeenCalledWith({
      topic: "topic",
      response: { id, result: { txHash: "AUTO", submitted: true, admission: "accepted", finalized: false } },
    });
    expect(mockStorage.touchTrustedDappPolicy).toHaveBeenCalledWith("rule");
    expect(queuedRequest(id)).toBeUndefined();
  });

  async function queueRequest(request: Record<string, unknown>): Promise<number> {
    await initializeWalletConnect();
    const id = nextRequestId++;
    mockHandlers.get("session_request")?.({
      id,
      topic: "topic",
      params: { chainId: `xian:${MOCK_CHAIN_ID}`, request },
    });
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await flush();
      if (queuedRequest(id)) return id;
    }
    throw new Error("request was not queued");
  }

  it("keeps the chi a request already carries and estimates nothing for a non-call", async () => {
    mockEstimateChi.mockImplementation(async () => ({ estimated: 2, supply: 4 }));
    const chi = await queueSendCall({ contract: "currency", function: "transfer", chi: 5 });
    const chiSupplied = await queueSendCall({ contract: "currency", function: "transfer", chiSupplied: 6 });
    const message = await queueRequest({ method: "xian_signMessage", params: { message: "hi" } });

    expect(queuedRequest(chi)?.chi).toBe("5");
    expect(queuedRequest(chiSupplied)?.chi).toBe("6");
    // Only the two calls are simulated (to tell what their unused chi costs).
    expect(mockEstimateChi).toHaveBeenCalledTimes(2);
    expect(queuedRequest(message)?.chi).toBeUndefined();
    expect(queuedRequest(message)?.trustSuggestion).toBeUndefined();
  });

  it("accepts the smallest positive chi estimate", async () => {
    mockEstimateChi.mockImplementation(async () => ({ estimated: 1, supply: 3 }));

    const id = await queueSendCall({ contract: "currency", function: "transfer" });

    expect(queuedRequest(id)?.chi).toBe("3");
  });

  it("approves a non-transaction request with trust requested but creates no rule", async () => {
    const id = await queueRequest({ method: "xian_signMessage", params: { message: "hi" } });

    await approveWalletConnectRequest(queuedRequest(id)!, { trust: "exact" });

    expect(mockRespondSessionRequest).toHaveBeenCalledWith({
      topic: "topic",
      response: { id, result: "signature" },
    });
    expect(mockProvider.createXianDappPolicyForRequest).not.toHaveBeenCalled();
  });

  it("drops an expired request", async () => {
    const id = await queueSendCall();

    mockHandlers.get("session_request_expire")?.({ id });

    expect(queuedRequest(id)).toBeUndefined();
  });

  it("carries domain verification into request summaries", async () => {
    const id = await queueSendCall(undefined, {
      verified: { origin: "https://evil.example", validation: "INVALID", verifyUrl: "" },
    });

    expect(queuedRequest(id)?.verification).toEqual({
      status: "mismatch",
      origin: "https://evil.example",
    });
  });
});

describe("sessions of a wallet that is gone", () => {
  const ended = () => mockDisconnectSession.mock.calls.map(([{ topic }]) => topic);

  beforeEach(() => {
    mockDisconnectSession.mockReset();
    mockDisconnectSession.mockImplementation(async () => undefined);
    mockOtherSessions = { "old-1": { topic: "old-1" }, "old-2": { topic: "old-2" } };
  });
  afterEach(() => { mockOtherSessions = {}; });

  it("all end once no wallet is stored, also when one of them cannot be told", async () => {
    mockStorage.loadWalletState.mockImplementation(async () => null);
    mockDisconnectSession.mockImplementationOnce(async () => { throw new Error("relay is away"); });
    await endOrphanedSessions();
    expect(ended()).toEqual(["old-1", "old-2", "topic"]);
  });

  it("end when another wallet took its place, and those of that wallet stay", async () => {
    mockStorage.loadWalletState.mockImplementation(async () => ({ ...WALLET_STATE, connectedOrigins: ["wc:topic"] }));
    await endOrphanedSessions();
    expect(ended()).toEqual(["old-1", "old-2"]);
  });

  it("end at the next start if the app was offline or closed meanwhile", async () => {
    const handlers = [...mockHandlers];
    await jest.isolateModulesAsync(async () => {
      jest.requireMock<Record<string, jest.Mock>>("../storage").loadWalletState!
        .mockImplementation(async () => ({ ...WALLET_STATE, connectedOrigins: ["wc:topic"] }));
      await (require("../walletconnect") as typeof import("../walletconnect")).initializeWalletConnect();
      await flush();
    });
    handlers.forEach(([event, handler]) => mockHandlers.set(event, handler));
    expect(ended()).toEqual(["old-1", "old-2"]);
  });

  it("stay when the wallet cannot be read", async () => {
    mockStorage.loadWalletState.mockImplementation(async () => { throw new Error("storage is busy"); });
    await expect(endOrphanedSessions()).rejects.toThrow("storage is busy");
    expect(ended()).toEqual([]);
  });
});

describe("WalletConnect proposal resolution", () => {
  let nextProposalId = 500;

  beforeEach(() => {
    mockApproveSession.mockReset();
    mockRejectSession.mockReset();
    mockRejectSession.mockImplementation(async () => undefined);
    mockStorage.loadWalletState.mockImplementation(async () => WALLET_STATE);
    mockPolicy.buildXianApprovedNamespaces!.mockReturnValue(granted(MOCK_CHAIN_ID));
  });

  const granted = (chainId: string) => ({
    xian: { chains: [`xian:${chainId}`], methods: ["xian_sendCall"], events: [], accounts: [] },
  });

  async function queueProposal(
    verifyContext?: unknown,
    metadata: Record<string, unknown> = { name: "Dapp", url: "https://app.example", icons: ["icon-a", "icon-b"] }
  ): Promise<number> {
    await initializeWalletConnect();
    const id = nextProposalId++;
    mockHandlers.get("session_proposal")?.({
      id,
      verifyContext,
      params: {
        id,
        proposer: {
          metadata,
        },
        requiredNamespaces: {
          xian: { chains: [`xian:${MOCK_CHAIN_ID}`], methods: ["xian_sendCall"] },
          [`xian:${MOCK_CHAIN_ID}`]: { methods: ["xian_signMessage"] },
        },
      },
    });
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await flush();
      if (getWalletConnectState().proposals.some((proposal) => proposal.id === id)) {
        return id;
      }
    }
    throw new Error("proposal was not queued");
  }

  it("refuses to connect to a network other than the one shown", async () => {
    const id = await queueProposal();
    mockPolicy.buildXianApprovedNamespaces!.mockReturnValue(granted("xian-other"));

    await expect(approveWalletConnectProposal(id)).rejects.toThrow("network changed");
    expect(mockApproveSession).not.toHaveBeenCalled();
  });

  it("shows the chains and methods that approving a proposal grants", async () => {
    const id = await queueProposal();

    expect(getWalletConnectState().proposals.find((proposal) => proposal.id === id)).toMatchObject({
      name: "Dapp",
      url: "https://app.example",
      icon: "icon-a",
      chains: [`xian:${MOCK_CHAIN_ID}`],
      methods: ["xian_sendCall"],
      verification: { status: "unverified" },
    });
  });

  it("summarizes a proposal whose dapp names no icon", async () => {
    const id = await queueProposal(undefined, { name: "Dapp", url: "https://app.example" });

    const proposal = getWalletConnectState().proposals.find((entry) => entry.id === id);
    expect(proposal?.name).toBe("Dapp");
    expect(proposal?.icon).toBeUndefined();
  });

  it("rejects a proposal the wallet cannot serve", async () => {
    mockStorage.loadWalletState.mockImplementation(async () => null);
    await initializeWalletConnect();
    const id = nextProposalId++;
    mockHandlers.get("session_proposal")?.({
      id,
      params: { id, proposer: { metadata: {} }, requiredNamespaces: {} },
    });
    for (let attempt = 0; attempt < 20 && mockRejectSession.mock.calls.length === 0; attempt += 1) {
      await flush();
    }

    expect(mockRejectSession).toHaveBeenCalledWith({ id, reason: expect.anything() });
    expect(getWalletConnectState().proposals.some((proposal) => proposal.id === id)).toBe(false);
  });

  it("drops an expired proposal", async () => {
    const id = await queueProposal();

    mockHandlers.get("proposal_expire")?.({ id });

    expect(getWalletConnectState().proposals.some((proposal) => proposal.id === id)).toBe(false);
  });

  it("does not restore a proposal that expired during the network lookup", async () => {
    await initializeWalletConnect();
    const network = deferred<string>();
    mockSigningChainId.mockImplementationOnce(() => network.promise);
    const id = nextProposalId++;
    mockHandlers.get("session_proposal")?.({
      id, params: { id, proposer: { metadata: { name: "Dapp" } }, requiredNamespaces: {} },
    });
    await flush();
    mockHandlers.get("proposal_expire")?.({ id });
    network.resolve(MOCK_CHAIN_ID);
    await flush();
    expect(getWalletConnectState().proposals.some(entry => entry.id === id)).toBe(false);
  });

  it("does not finish connecting when a proposal expires during approval", async () => {
    const id = await queueProposal();
    const network = deferred<string>();
    mockSigningChainId.mockImplementationOnce(() => network.promise);
    mockApproveSession.mockImplementation(async () => ({ topic: "stale" }));
    const approval = approveWalletConnectProposal(id);
    await flush();
    mockHandlers.get("proposal_expire")?.({ id });
    network.resolve(MOCK_CHAIN_ID);
    await expect(approval).rejects.toThrow("expired");
    expect(mockApproveSession).not.toHaveBeenCalled();
  });

  it("shows whether the proposing domain was verified", async () => {
    const id = await queueProposal({
      verified: { origin: "https://app.example", validation: "VALID", verifyUrl: "", isScam: true },
    });

    expect(
      getWalletConnectState().proposals.find((proposal) => proposal.id === id)?.verification
    ).toEqual({ status: "scam", origin: "https://app.example" });
  });

  it("approves a proposal once and ignores a rejection while approving", async () => {
    const id = await queueProposal();
    const approval = deferred<{ topic: string }>();
    mockApproveSession.mockImplementation(() => approval.promise);

    const first = approveWalletConnectProposal(id);
    const second = approveWalletConnectProposal(id);
    await expect(second).rejects.toThrow("already being processed");
    await rejectWalletConnectProposal(id);
    approval.resolve({ topic: "new-topic" });
    await first;

    expect(mockApproveSession).toHaveBeenCalledTimes(1);
    expect(mockRejectSession).not.toHaveBeenCalled();
    const update = mockStorage.updateWalletState!.mock.calls.at(-1)![0] as (state: object) => object;
    expect(update({ connectedOrigins: ["wc:old"] })).toMatchObject({ connectedOrigins: ["wc:old", "wc:new-topic"] });
    expect(getWalletConnectState().proposals.some((proposal) => proposal.id === id)).toBe(false);
  });

  it("knows since when an app is connected", async () => {
    await initializeWalletConnect();
    expect(getWalletConnectState().sessions).toEqual([expect.objectContaining({ topic: "topic", connectedAt: APPROVED_AT })]);
  });

  it("ends the connections a new one replaces, once the new one stands", async () => {
    const order: string[] = [];
    mockApproveSession.mockImplementation(async () => { order.push("approved"); return { topic: "new-topic" }; });
    mockDisconnectSession.mockImplementation(async ({ topic }) => { order.push(`ended ${topic}`); });

    await approveWalletConnectProposal(await queueProposal(), ["old-1", "old-2"]);
    expect(order).toEqual(["approved", "ended old-1", "ended old-2"]);

    order.length = 0;
    await approveWalletConnectProposal(await queueProposal());
    expect(order).toEqual(["approved"]);

    order.length = 0;
    mockApproveSession.mockImplementation(async () => { throw new Error("relay is away"); });
    await expect(approveWalletConnectProposal(await queueProposal(), ["old-1"])).rejects.toThrow("relay is away");
    expect(order).toEqual([]);
  });

  it("counts as connected when a connection it replaces cannot be told", async () => {
    mockApproveSession.mockImplementation(async () => ({ topic: "new" }));
    mockDisconnectSession.mockClear();
    mockDisconnectSession.mockImplementationOnce(async () => { throw new Error("relay is away"); });
    await approveWalletConnectProposal(await queueProposal(), ["old-1", "old-2"]);
    expect(mockDisconnectSession.mock.calls.map(([{ topic }]) => topic)).toEqual(["old-1", "old-2"]);
  });

  it("rejects a pending proposal the user declines and forgets it", async () => {
    const id = await queueProposal();

    await rejectWalletConnectProposal(id);
    await rejectWalletConnectProposal(id);

    expect(mockRejectSession).toHaveBeenCalledTimes(1);
    expect(mockRejectSession).toHaveBeenCalledWith({ id, reason: expect.anything() });
    expect(getWalletConnectState().proposals.some((proposal) => proposal.id === id)).toBe(false);
  });

  it("keeps a declined proposal answerable when sending the rejection fails", async () => {
    const id = await queueProposal();
    mockRejectSession.mockImplementationOnce(async () => {
      throw new Error("relay offline");
    });

    await expect(rejectWalletConnectProposal(id)).rejects.toThrow("relay offline");
    expect(getWalletConnectState().proposals.some((proposal) => proposal.id === id)).toBe(true);

    await rejectWalletConnectProposal(id);
    expect(mockRejectSession).toHaveBeenCalledTimes(2);
    expect(getWalletConnectState().proposals.some((proposal) => proposal.id === id)).toBe(false);
  });

  it("refuses to approve a proposal that is not pending", async () => {
    await queueProposal();

    await expect(approveWalletConnectProposal(987654)).rejects.toThrow(
      "WalletConnect proposal not found"
    );
    expect(mockApproveSession).not.toHaveBeenCalled();
  });
});

