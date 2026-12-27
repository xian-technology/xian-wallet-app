import { act, renderHook } from "@testing-library/react-native";
import { useUpgrade } from "../use-upgrade";
import type { WalletUpgrade } from "../wallet-controller";

const account = (publicKey: string) => ({ publicKey, others: [] });
const open = (publicKey: string): WalletUpgrade =>
  ({ ...account(publicKey), state: "open", cost: "1", balance: "2", missing: null, left: "1", keys: "none" });
const getUpgrade = jest.fn();
const refresh = jest.fn(async () => undefined);
const props = (address: string, watching = true) => ({ controller: { getUpgrade }, account: `net:${address}`, address, watching, refresh });
const wait = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });

beforeEach(() => { jest.useFakeTimers(); jest.clearAllMocks(); });
afterEach(() => jest.useRealTimers());

it("looks again only while the account needs something, and keeps what it knows without an answer", async () => {
  getUpgrade.mockResolvedValue(open("a"));
  const { result, rerender } = await renderHook((p: ReturnType<typeof props>) => useUpgrade(p), { initialProps: props("a") });
  await wait(0);
  expect(result.current.upgrade).toEqual(open("a"));
  getUpgrade.mockRejectedValue(new Error("node is down"));
  await wait(5_000);
  expect(result.current.upgrade).toEqual(open("a"));
  await rerender(props("a", false));
  expect(result.current.upgrade).toEqual(open("a"));
  const asked = getUpgrade.mock.calls.length;
  await wait(20_000);
  expect(getUpgrade).toHaveBeenCalledTimes(asked);

  getUpgrade.mockResolvedValue({ ...account("a"), state: "done" });
  await rerender(props("a"));
  await wait(5_000);
  expect(result.current.upgrade?.state).toBe("done");
  const done = getUpgrade.mock.calls.length;
  await wait(20_000);
  expect(getUpgrade).toHaveBeenCalledTimes(done);
});

it("shows nothing of another account, and reads the wallet again when the search chose one", async () => {
  getUpgrade.mockResolvedValue(open("b"));
  const { result, rerender } = await renderHook((p: ReturnType<typeof props>) => useUpgrade(p), { initialProps: props("a") });
  await wait(0);
  expect(result.current.upgrade).toBeNull();
  expect(refresh).toHaveBeenCalled();
  await rerender(props("b"));
  await wait(0);
  expect(result.current.upgrade).toEqual(open("b"));
});

it("asks again until the network answered for the first time", async () => {
  getUpgrade.mockRejectedValueOnce(new Error("timeout")).mockResolvedValue(open("a"));
  const { result } = await renderHook((p: ReturnType<typeof props>) => useUpgrade(p), { initialProps: props("a") });
  await wait(0);
  expect(result.current.upgrade).toBeNull();
  await wait(5_000);
  expect(result.current.upgrade).toEqual(open("a"));
});
