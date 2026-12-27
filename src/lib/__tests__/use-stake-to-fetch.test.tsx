import { act, renderHook } from "@testing-library/react-native";
import { useStakeToFetch } from "../use-stake-to-fetch";

const mockToFetch = jest.fn();
jest.mock("@xian-tech/client", () => ({ stakeToFetch: (...args: unknown[]) => mockToFetch(...args) }));

const rpc = { accountReader: () => "reader" };
const passes = () => act(async () => undefined);

beforeEach(() => jest.resetAllMocks());

type Props = { account?: string; network?: string; watching?: boolean; balances?: object };
const hook = (first: Props = {}) => renderHook(({ account = "alice", network = "local", watching = true, balances }: Props) =>
  useStakeToFetch(rpc as never, account, network, watching, balances), { initialProps: first });

it("is looked for with every new balance, and stays known without an answer", async () => {
  mockToFetch.mockResolvedValueOnce("5.5").mockRejectedValueOnce(new Error("offline")).mockResolvedValue(null);
  const { result, rerender } = await hook();
  await passes();
  expect(result.current).toBe("5.5");
  expect(mockToFetch).toHaveBeenCalledWith("reader", "alice");
  await rerender({ balances: {} });
  await passes();
  expect(result.current).toBe("5.5");
  await rerender({ balances: {} });
  await passes();
  expect(result.current).toBeNull();
});

it("belongs to one account on one network", async () => {
  mockToFetch.mockResolvedValueOnce("5.5").mockImplementation(() => new Promise(() => undefined));
  const { result, rerender } = await hook();
  await passes();
  await rerender({ account: "bob" });
  expect(result.current).toBeNull();
  await rerender({ account: "alice", network: "other" });
  expect(result.current).toBeNull();
});

it("is unknown where the wallet may not ask the node", async () => {
  const closed = { accountReader: () => { throw new Error("Use https."); } };
  const { result } = await renderHook(() => useStakeToFetch(closed as never, "alice", "local", true));
  await passes();
  expect(result.current).toBeNull();
});

it("is not asked for while the wallet is locked", async () => {
  await hook({ watching: false });
  await passes();
  expect(mockToFetch).not.toHaveBeenCalled();
});

it("is not set back by an older answer that comes late", async () => {
  let late = (_: string) => {};
  mockToFetch.mockImplementationOnce(() => new Promise((resolve) => { late = resolve; })).mockResolvedValue(null);
  const { result, rerender } = await hook();
  await rerender({ balances: {} });
  await passes();
  await act(async () => late("5.5"));
  expect(result.current).toBeNull();
});
