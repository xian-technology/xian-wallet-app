import { act, renderHook } from "@testing-library/react-native";

const mockUseWallet = jest.fn();
const mockOverview = jest.fn();
const mockReceived = jest.fn();
let mockAppState = "active";

jest.mock("../wallet-context", () => ({ useWallet: () => mockUseWallet() }));
jest.mock("../use-app-state", () => ({ useAppState: () => mockAppState }));
jest.mock("@xian-tech/client", () => ({
  stakingOverview: (...args: unknown[]) => mockOverview(...args),
  rewardsReceived: (...args: unknown[]) => mockReceived(...args)
}));

import { useStaking } from "../use-staking";

const overview = (free: (number | null)[] = []) => ({ positions: [], leaving: free.map((date, id) => ({ id, free: date })) });
const rpc = { accountReader: () => "reader", getFeePolicy: jest.fn() };
const wallet = (publicKey: string) => mockUseWallet.mockReturnValue({ rpc, state: { publicKey, rpcUrl: "http://node", activeNetworkId: "local" } });
const passes = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  mockAppState = "active";
  wallet("alice");
  rpc.getFeePolicy.mockResolvedValue({ txFeeMode: "paid_metered", chiRate: 500n, maxTxChi: 200_000 });
  mockOverview.mockImplementation(async () => overview());
  mockReceived.mockImplementation(async () => "3");
});
afterEach(() => { jest.useRealTimers(); });

describe("the staking of the account in use", () => {
  it("comes before the slower history", async () => {
    let tell = (_: string) => {};
    mockReceived.mockImplementation(() => new Promise((resolve) => { tell = resolve; }));
    const { result } = await renderHook(() => useStaking());
    await passes(0);
    expect(result.current).toMatchObject({ overview: overview(), feePolicy: { txFeeMode: "paid_metered", chiRate: 500n, maxTxChi: 200_000 }, received: undefined, error: null });
    expect(mockOverview).toHaveBeenCalledWith("reader", "alice");
    await act(async () => tell("3"));
    expect(result.current.received).toBe("3");
  });

  it("keeps what is known when a later read fails, and says so", async () => {
    const { result } = await renderHook(() => useStaking());
    await passes(0);
    mockOverview.mockRejectedValue(new Error("offline"));
    let failure: unknown;
    await act(async () => { await result.current.reload().catch((error) => { failure = error; }); });
    expect(failure).toEqual(new Error("offline"));
    expect(result.current).toMatchObject({ overview: overview(), error: "offline" });
  });

  it("reads again until a date is set, and shows when one has come", async () => {
    mockOverview.mockImplementationOnce(async () => overview([null]));
    let draws = 0;
    const { unmount } = await renderHook(() => { draws++; return useStaking(); });
    await passes(0);
    mockOverview.mockImplementation(async () => overview([Date.now() + 60_000]));
    await passes(2_000);
    expect(mockOverview).toHaveBeenCalledTimes(2);
    const before = draws;
    await passes(61_000);
    expect(draws).toBeGreaterThan(before);
    expect(mockOverview).toHaveBeenCalledTimes(2);
    // A date that has come is over: nothing draws again and again.
    const after = draws;
    await passes(60_000);
    expect(draws).toBe(after);
    await unmount();
  });

  it("reads again when the app comes back", async () => {
    const { rerender } = await renderHook(() => useStaking());
    await passes(0);
    mockAppState = "background";
    await rerender({});
    mockAppState = "active";
    await rerender({});
    await passes(0);
    expect(mockOverview).toHaveBeenCalledTimes(2);
  });

  it("forgets the account before", async () => {
    const { result, rerender } = await renderHook(() => useStaking());
    await passes(0);
    mockOverview.mockImplementation(() => new Promise(() => undefined));
    wallet("bob");
    await rerender({});
    expect(result.current).toMatchObject({ overview: undefined, received: undefined, feePolicy: null });
  });

  it("does not keep another chain's rewards when an edited preset fails to load", async () => {
    const { result, rerender } = await renderHook(() => useStaking());
    await passes(0);
    expect(result.current.received).toBe("3");
    mockOverview.mockRejectedValue(new Error("offline"));
    mockUseWallet.mockReturnValue({ rpc, state: {
      publicKey: "alice", rpcUrl: "http://node", activeNetworkId: "local",
      networkPresets: [{ id: "local", chainId: "new" }]
    } });
    await rerender({});
    await passes(0);
    expect(result.current).toMatchObject({ overview: undefined, received: undefined, feePolicy: null, error: "offline" });
  });

  it("drops an answer about the account before", async () => {
    let tell = (_: unknown) => {};
    mockOverview.mockImplementationOnce(() => new Promise((resolve) => { tell = resolve; }));
    const { result, rerender } = await renderHook(() => useStaking());
    await passes(0);
    wallet("bob");
    await rerender({});
    await act(async () => tell(overview([null])));
    await passes(0);
    expect(result.current).toMatchObject({ overview: overview(), received: "3" });
  });
});
