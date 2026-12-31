import React from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react-native";
import { Platform, Text } from "react-native";
import { ACCOUNT_TEXT } from "@xian-tech/client";
import { NewerWalletDataError } from "../newer-wallet";
import { WalletProvider, useWallet } from "../wallet-context";

const START = 1_800_000_000_000;
const mockLock = jest.fn(async () => { mockSession = null; });
const mockExtend = jest.fn(async (): Promise<number | null> => Date.now() + 300_000);

jest.mock("../wallet-controller", () => ({
  createWalletController: () => ({ lock: mockLock, addNewAccounts: async () => false, meetNetwork: () => mockMeetNetwork() }),
  extendUnlockedSession: () => mockExtend(),
  loadUnlockedWalletMaterial: async () => mockSession
}));
jest.mock("../storage", () => ({
  loadWalletState: async () => {
    if (mockWallet instanceof Error) throw mockWallet;
    return mockWallet;
  },
  loadContacts: () => mockLoadContacts(),
  updateWalletState: async (update: (state: unknown) => unknown) => (mockWallet = update(mockWallet))
}));
const mockMeetNetwork = jest.fn(async () => ({ changed: false, contradiction: false }));
const mockLoadContacts = jest.fn(async (): Promise<never[]> => []);
const mockSuccessTap = jest.fn();
jest.mock("../haptics", () => ({ successTap: () => mockSuccessTap() }));
const mockLoadIcons = jest.fn(async (state: unknown) => state);
jest.mock("../asset-icons", () => ({ loadMissingAssetIcons: (state: unknown) => mockLoadIcons(state) }));
const mockStakeToFetch = jest.fn(async (): Promise<string | null> => null);
jest.mock("@xian-tech/client", () => ({ ...jest.requireActual("@xian-tech/client"), stakeToFetch: () => mockStakeToFetch() }));
jest.mock("../network-client", () => ({ rpcClientForState: ({ rpcUrl }: { rpcUrl: string }) => mockNodes[rpcUrl] }));

const mockLoadPreferences = jest.fn(async (): Promise<object> => ({}));
const mockSavePreferences = jest.fn(async (_: object) => undefined);
jest.mock("../preferences", () => ({ DEFAULT_PREFERENCES: {}, loadPreferences: () => mockLoadPreferences(), savePreferences: (prefs: object) => mockSavePreferences(prefs) }));

let mockWallet: unknown = null;
let mockSession: { expiresAt: number } | null;
/** Each node's answers, given when the test says so. */
const mockNodes: Record<string, { getMultipleBalanceResults: jest.Mock; askChainId: jest.Mock; lookupAccount: jest.Mock; watchTransfers: jest.Mock; accountReader?: () => object }> = {};

const seen: unknown[] = [];
let wallet: ReturnType<typeof useWallet>;
function Page() {
  wallet = useWallet();
  seen.push(wallet.state);
  return <Text>{wallet.state.unlocked ? "open" : "locked"}</Text>;
}

beforeEach(() => {
  jest.useFakeTimers({ now: START });
  mockExtend.mockClear();
  mockWallet = null;
  mockSession = { expiresAt: START + 300_000 };
});
afterEach(() => jest.useRealTimers());

const wait = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });

it("locks five minutes after the last touch, not after unlocking", async () => {
  const screen = await render(<WalletProvider><Page /></WalletProvider>);
  await wait(0);
  await wait(240_000);
  const before = seen.length;
  await fireEvent(screen.getByText("open"), "touchStart");
  await wait(299_999);
  expect(screen.getByText("open")).toBeTruthy();
  // Pages must not start over because the time moved.
  expect(seen.length).toBe(before);
  await wait(1);
  expect(screen.getByText("locked")).toBeTruthy();
});

it("opens only once it knows whether steps of the setup are left", async () => {
  let answer = (_: object) => {};
  mockLoadPreferences.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
  await render(<WalletProvider><Page /></WalletProvider>);
  await wait(1_000);
  // Home would open first, and the pages do not change places afterwards.
  expect(wallet.state.loading).toBe(true);
  await act(async () => answer({ afterSetup: "created" }));
  await wait(0);
  expect(wallet).toMatchObject({ state: { loading: false, unlocked: true }, prefs: { afterSetup: "created" } });
});

it("opens without its settings when they cannot be read", async () => {
  mockLoadPreferences.mockRejectedValueOnce(new Error("disk"));
  const screen = await render(<WalletProvider><Page /></WalletProvider>);
  await wait(0);
  expect(screen.getByText("open")).toBeTruthy();
});

it("knows data of a newer app from no wallet", async () => {
  mockWallet = new NewerWalletDataError();
  await render(<WalletProvider><Page /></WalletProvider>);
  await wait(0);
  expect(wallet.state).toMatchObject({ loading: false, needsUpdate: true, hasWallet: false });
});

it("does not open a locked wallet at a touch", async () => {
  const screen = await render(<WalletProvider><Page /></WalletProvider>);
  await wait(300_000);
  mockExtend.mockResolvedValueOnce(null);
  await fireEvent(screen.getByText("locked"), "touchStart");
  await wait(0);
  expect(screen.getByText("locked")).toBeTruthy();
});

it("follows a new auto-lock time at once, also a shorter one and none", async () => {
  const screen = await render(<WalletProvider><Page /></WalletProvider>);
  await wait(0);
  mockExtend.mockImplementationOnce(async () => {
    // The time counts from the stored setting.
    expect(mockSavePreferences).toHaveBeenLastCalledWith({ autoLockMinutes: null });
    return Number.MAX_SAFE_INTEGER;
  });
  await act(() => wallet.setAutoLock(null));
  expect(wallet.prefs.autoLockMinutes).toBeNull();
  await wait(40 * 24 * 60 * 60_000);
  expect(screen.getByText("open")).toBeTruthy();

  mockExtend.mockImplementationOnce(async () => Date.now() + 60_000);
  await act(() => wallet.setAutoLock(1));
  await wait(59_999);
  expect(screen.getByText("open")).toBeTruthy();
  await wait(1);
  expect(screen.getByText("locked")).toBeTruthy();
});

describe("what belongs to one network and account", () => {
  const on = (rpcUrl: string, publicKey = "alice") => ({
    publicKey, rpcUrl, activeNetworkId: rpcUrl, networkPresets: [{ id: rpcUrl, name: rpcUrl, rpcUrl }],
    watchedAssets: [{ contract: "currency" }], assetNetworkStates: {}
  });
  /** A node whose balance answers wait for the returned function. */
  function node(name: string) {
    const answers: Array<(balance: string | null) => void> = [];
    mockNodes[name] = {
      askChainId: jest.fn(async () => "xian-1"),
      lookupAccount: jest.fn(async () => null),
      watchTransfers: jest.fn(() => () => undefined),
      getMultipleBalanceResults: jest.fn(() => new Promise((resolve) => {
        answers.push((balance) => resolve([{ contract: "currency", balance, status: balance ? "available" : "unknown" }]));
      }))
    };
    return (balance: string | null) => act(async () => { answers.shift()?.(balance); });
  }
  const show = async (next: object) => {
    mockWallet = next;
    await act(async () => { await wallet.refresh(); void wallet.refreshBalances(); });
  };
  const xian = () => wallet.state.assetBalances.currency;
  const configured = (chainId: string) => ({
    ...on("a"), networkPresets: [{ ...on("a").networkPresets[0], chainId }]
  });

  it("asks for no balance while the account has no address, and says why", async () => {
    node("a");
    mockWallet = { ...on("a", ""), activeAccountIndex: 0, accounts: [{ index: 0, name: "Account 1", publicKey: "alice", encryptedPrivateKey: "x" }] };
    await render(<WalletProvider><Page /></WalletProvider>);
    await wait(0);
    await act(async () => { await wallet.refreshBalances(); });
    expect(mockNodes.a!.getMultipleBalanceResults).not.toHaveBeenCalled();
    expect(wallet.state).toMatchObject({ publicKey: undefined, missingAddress: ACCOUNT_TEXT.waiting, accounts: [{ index: 0, name: "Account 1" }], balancesLoading: false });
  });

  it("knows the chain of the network from its last answer", async () => {
    mockWallet = { ...on("a", "alice"), lastChains: { a: { rpcUrl: "a", chainId: "chain-a" } } };
    await render(<WalletProvider><Page /></WalletProvider>);
    await wait(0);
    expect(wallet.state.knownChainId).toBe("chain-a");
  });

  it("asks for the address every few seconds, also while the network is away", async () => {
    node("a");
    mockNodes.a!.askChainId.mockRejectedValue(new Error("offline"));
    mockMeetNetwork.mockRejectedValue(new Error("offline"));
    mockWallet = { ...on("a", ""), accounts: [{ index: 0, name: "Account 1", publicKey: "alice", encryptedPrivateKey: "x" }] };
    await render(<WalletProvider><Page /></WalletProvider>);
    await wait(1);
    expect(wallet.networkStatus).toBe("unreachable");
    mockNodes.a!.askChainId.mockResolvedValue("xian-1");
    mockMeetNetwork.mockImplementation(async () => {
      mockWallet = on("a");
      return { changed: true, contradiction: false };
    });
    await wait(5_000);
    expect(wallet.state.publicKey).toBe("alice");
    expect(wallet.networkStatus).toBe("ready");
    mockMeetNetwork.mockImplementation(async () => ({ changed: false, contradiction: false }));
  });

  it.each([
    ["network", on("b")],
    ["chain configured for the same RPC", configured("next")],
    ["account", on("a", "bob")]
  ])("forgets the balance when the %s changes", async (_what, next) => {
    const answerA = node("a");
    node("b");
    mockWallet = on("a");
    await render(<WalletProvider><Page /></WalletProvider>);
    await wait(0);
    await answerA("500");
    expect(xian()).toBe("500");
    await act(async () => { await wallet.refresh(); });
    expect(xian()).toBe("500");
    await show(next);
    expect(xian()).toBeUndefined();
  });

  it("knows of stake that is free", async () => {
    node("a");
    mockNodes.a!.accountReader = () => ({});
    mockStakeToFetch.mockResolvedValue("5.5");
    mockWallet = on("a");
    await render(<WalletProvider><Page /></WalletProvider>);
    await wait(0);
    expect(wallet.stakeToFetch).toBe("5.5");
  });

  it("drops the previous chain's read and asks for balances when editing a preset in place", async () => {
    const answer = node("a");
    mockWallet = configured("first");
    await render(<WalletProvider><Page /></WalletProvider>);
    await wait(0);
    mockWallet = configured("second");
    await act(() => wallet.refresh());
    await answer("500");
    expect(xian()).toBeUndefined();
    await answer("7");
    expect(xian()).toBe("7");
  });

  it("does not show the old name or free stake while the edited network is unavailable", async () => {
    node("a");
    mockNodes.a!.accountReader = () => ({});
    mockStakeToFetch.mockResolvedValueOnce("5.5").mockRejectedValueOnce(new Error("offline"));
    mockNodes.a!.lookupAccount.mockResolvedValueOnce({ account: "alice", name: "first" })
      .mockReturnValueOnce(new Promise(() => {}));
    mockWallet = configured("first");
    await render(<WalletProvider><Page /></WalletProvider>);
    await wait(0);
    expect(wallet.accountProfile?.name).toBe("first");
    expect(wallet.stakeToFetch).toBe("5.5");
    mockWallet = configured("second");
    await act(() => wallet.refresh());
    expect(wallet.stakeToFetch).toBeNull();
    expect(wallet.accountProfile).toBeNull();
  });

  /** A node that has yet to answer for the icon of a token. */
  function slowIcons() {
    let found = (_state: unknown) => {};
    mockLoadIcons.mockImplementationOnce(() => new Promise((resolve) => { found = resolve; }));
    return (state: unknown) => act(async () => found(state));
  }

  it("locks at once, also when the node is slow", async () => {
    node("a");
    mockWallet = on("a");
    const screen = await render(<WalletProvider><Page /></WalletProvider>);
    await wait(0);
    const answer = slowIcons();
    mockSession = null;
    await act(async () => { void wallet.refresh(); });
    expect(screen.getByText("locked")).toBeTruthy();
    await answer({ ...on("a"), watchedAssets: [{ contract: "currency", icon: "data:" }] });
    expect(wallet.state.watchedAssets).toEqual([{ contract: "currency", icon: "data:" }]);
    expect(screen.getByText("locked")).toBeTruthy();
  });

  it.each([
    { watchedAssets: [{ contract: "currency", icon: "data:" }] },
    { assetNetworkStates: { a: { currency: { status: "available" } } } },
  ])("shows what the node tells about the tokens: %j", async (told) => {
    node("a");
    mockWallet = on("a");
    mockLoadIcons.mockImplementationOnce(async (state) => ({ ...(state as object), ...told }));
    await render(<WalletProvider><Page /></WalletProvider>);
    await wait(0);
    expect(wallet.state).toMatchObject(told);
  });

  it("does not go back to the network it left when its icons come late", async () => {
    node("a"); node("b");
    mockWallet = on("a");
    await render(<WalletProvider><Page /></WalletProvider>);
    await wait(0);
    const answer = slowIcons();
    await act(async () => { void wallet.refresh(); });
    mockWallet = on("b");
    await act(() => wallet.refresh());
    await answer({ ...on("a"), watchedAssets: [{ contract: "con_a" }] });
    expect(wallet.state).toMatchObject({ rpcUrl: "b", watchedAssets: [{ contract: "currency" }] });
    expect(wallet.rpc).toBe(mockNodes.b);
  });

  it("stays locked when an earlier refresh was still reading the session", async () => {
    node("a");
    mockWallet = on("a");
    const screen = await render(<WalletProvider><Page /></WalletProvider>);
    await wait(0);
    let contactsRead = (_contacts: never[]) => {};
    mockLoadContacts.mockImplementationOnce(() => new Promise((resolve) => { contactsRead = resolve; }));
    await act(async () => { void wallet.refresh(); });
    mockSession = null;
    await act(() => wallet.refresh());
    await act(async () => contactsRead([]));
    expect(screen.getByText("locked")).toBeTruthy();
  });

  it("ignores a late answer from the network it left", async () => {
    const answerA = node("a"), answerB = node("b");
    mockWallet = on("a");
    await render(<WalletProvider><Page /></WalletProvider>);
    await wait(0);
    await show(on("b"));
    await answerB("7");
    await answerA("500");
    expect(xian()).toBe("7");
    expect(wallet.state.balancesLoading).toBe(false);
  });

  /** An unlocked wallet that shows 500 XIAN, and how its node answers from then on. */
  async function openWith500() {
    const answer = node("a");
    mockWallet = { ...on("a"), watchedAssets: [{ contract: "currency", symbol: "XIAN" }, { contract: "con_token" }, { contract: "con_spam", hidden: true }] };
    await render(<WalletProvider><Page /></WalletProvider>);
    await wait(0);
    await answer("500");
    expect(xian()).toBe("500");
    return answer;
  }

  it("keeps the known balance when the node gives none", async () => {
    const answer = await openWith500();
    await act(async () => { void wallet.refreshBalances(); });
    expect(xian()).toBe("500");
    await answer(null);
    expect(xian()).toBe("500");
    expect(wallet.state.balancesLoading).toBe(false);
  });

  it("does not let an earlier question overwrite the answer to a later one", async () => {
    await openWith500();
    const waiting: Array<(balance: string) => void> = [];
    mockNodes.a.getMultipleBalanceResults.mockImplementation(() => new Promise((resolve) => {
      waiting.push((balance) => resolve([{ contract: "currency", balance, status: "available" }]));
    }));
    await act(async () => { void wallet.refreshBalances(); });
    await act(async () => { void wallet.refreshBalances(); });
    await act(async () => { waiting[1]("505"); });
    await act(async () => { waiting[0]("500"); });
    expect(xian()).toBe("505");
  });

  it("does not follow transfers on a node of another network", async () => {
    node("a");
    mockNodes.a.askChainId.mockRejectedValue(new Error("refused"));
    mockWallet = on("a");
    await render(<WalletProvider><Page /></WalletProvider>);
    await wait(0);
    expect(wallet.networkStatus).toBe("unreachable");
    expect(mockNodes.a.watchTransfers).not.toHaveBeenCalled();
  });

  it("follows transfers and says what came in", async () => {
    const answer = await openWith500();
    expect(mockNodes.a.watchTransfers).toHaveBeenCalledTimes(1);
    const [address, contracts, change] = mockNodes.a.watchTransfers.mock.calls[0];
    expect([address, contracts]).toEqual(["alice", ["currency", "con_token"]]);
    await act(async () => change([{ contract: "currency", amount: "5.00" }, { contract: "con_token", amount: "2" }]));
    expect(wallet.toast).toMatchObject({ message: "Received 5 XIAN, 2 con_token", tone: "success" });
    expect(mockSuccessTap).toHaveBeenCalledTimes(1);
    await answer("505");
    expect(xian()).toBe("505");
  });
});

describe("desktop session", () => {
  const system = Platform.OS;
  const original = { addEventListener: window.addEventListener, removeEventListener: window.removeEventListener };
  const location = window.location;
  const reload = jest.fn();
  const handlers = new Map<string, (event: object) => void>();
  const emit = async (type: string, props: object = {}) => {
    const event = { type, isTrusted: true, preventDefault: jest.fn(), stopImmediatePropagation: jest.fn(), ...props };
    await act(async () => handlers.get(type)?.(event));
    return event;
  };
  beforeEach(async () => {
    mockLock.mockClear();
    reload.mockClear();
    mockLoadPreferences.mockResolvedValue({ autoLockMinutes: 5 });
    Platform.OS = "web";
    Object.assign(window, {
      location: { reload },
      addEventListener: (type: string, handle: (event: object) => void) => handlers.set(type, handle),
      removeEventListener: (type: string, handle: (event: object) => void) => {
        if (handlers.get(type) === handle) handlers.delete(type);
      }
    });
    await render(<WalletProvider><Page /></WalletProvider>);
    await wait(0);
  });
  afterEach(async () => {
    await cleanup();
    Platform.OS = system;
    mockLoadPreferences.mockResolvedValue({});
    Object.assign(window, original, { location });
    handlers.clear();
  });

  it.each(["keydown", "pointerdown", "wheel"])("resets the countdown on %s and clears keys when it runs out", async (type) => {
    await wait(240_000);
    await emit(type, { key: "a" });
    await wait(299_999);
    expect(wallet.state.unlocked).toBe(true);
    await wait(1);
    expect(wallet.state.unlocked).toBe(false);
    expect(mockLock).toHaveBeenCalledTimes(1);
    await emit(type, { key: "a" });
    expect(mockExtend).toHaveBeenCalledTimes(1);
  });

  it("drops pending password and phrase inputs on sleep before a session opens", async () => {
    await emit("xian-lock");
    expect(wallet.state.unlocked).toBe(false);
    await emit("xian-lock");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("clears entry fields after inactivity but leaves the untouched welcome and lock pages alone", async () => {
    await emit("xian-lock");
    await wait(600_000);
    expect(reload).not.toHaveBeenCalled();
    await emit("keydown", { key: "a" });
    await wait(60_000);
    await emit("wheel");
    await wait(299_999);
    expect(reload).not.toHaveBeenCalled();
    await wait(1);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does not extend the session on mouse movement, synthetic events or window focus", async () => {
    await emit("pointermove");
    await emit("pointerdown", { isTrusted: false });
    await emit("focus");
    expect(mockExtend).not.toHaveBeenCalled();
    jest.setSystemTime(START + 300_000);
    await emit("focus");
    expect(mockLock).toHaveBeenCalledTimes(1);
    expect(wallet.state.unlocked).toBe(false);
  });

  it("blocks the first action after suspension when the wallet expired while asleep", async () => {
    jest.setSystemTime(START + 300_000);
    const event = await emit("pointerdown");
    expect(event.stopImmediatePropagation).toHaveBeenCalled();
    expect(mockExtend).not.toHaveBeenCalled();
    expect(wallet.state.unlocked).toBe(false);
  });

  it.each([{ ctrlKey: true }, { metaKey: true }])("locks on the %p + L shortcut", async (modifier) => {
    const event = await emit("keydown", { key: "l", ...modifier });
    expect(event.preventDefault).toHaveBeenCalled();
    expect(mockLock).toHaveBeenCalledTimes(1);
    expect(wallet.sessionDeadline.current).toBe(0);
    expect(wallet.state.unlocked).toBe(false);
  });

  it("locks on a native sleep notice even with the longest deadline", async () => {
    wallet.sessionDeadline.current = Number.MAX_SAFE_INTEGER;
    await emit("xian-lock");
    expect(mockLock).toHaveBeenCalledTimes(1);
    expect(wallet.state.unlocked).toBe(false);
  });
});
