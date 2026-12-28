import { act, renderHook } from "@testing-library/react-native";
import { ACCOUNT_TEXT } from "@xian-tech/client";
import { useNetworkAccounts, type AddressState } from "../use-network-accounts";

const meetNetwork = jest.fn(), addNewAccounts = jest.fn(async () => false);
const refresh = jest.fn(async () => undefined);
const props = (network: string, { address = "checked" as AddressState, open = true, watching = true } = {}) => ({ controller: { addNewAccounts, meetNetwork }, network, address, open, watching, refresh });
const wait = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const show = (initialProps: ReturnType<typeof props>) => renderHook((p: ReturnType<typeof props>) => useNetworkAccounts(p), { initialProps });

beforeEach(() => { jest.useFakeTimers(); jest.clearAllMocks(); });
afterEach(() => jest.useRealTimers());

it.each(["none", "unchecked"] as const)("asks soon again while the address is %s, and reads the wallet again when something changed", async (address) => {
  meetNetwork.mockRejectedValueOnce(new Error("down")).mockResolvedValue({ changed: true, contradiction: false });
  const { rerender } = await show(props("a", { address }));
  await wait(0);
  expect(refresh).not.toHaveBeenCalled();
  await wait(5_000);
  expect(refresh).toHaveBeenCalledTimes(1);
  meetNetwork.mockResolvedValue({ changed: false, contradiction: false });
  await rerender(props("a"));
  await wait(0);
  const asked = meetNetwork.mock.calls.length;
  await wait(29_000);
  expect(meetNetwork).toHaveBeenCalledTimes(asked);
  await wait(1_000);
  expect(meetNetwork).toHaveBeenCalledTimes(asked + 1);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("warns of a node that contradicts, on its network only, until it answers right again", async () => {
  meetNetwork.mockResolvedValue({ changed: false, contradiction: true });
  const { result, rerender } = await show(props("a"));
  await wait(0);
  expect(result.current).toBe(ACCOUNT_TEXT.contradiction);
  meetNetwork.mockResolvedValue({ changed: false, contradiction: false });
  await rerender(props("b"));
  expect(result.current).toBeUndefined();
  meetNetwork.mockResolvedValue({ changed: false, contradiction: true });
  await rerender(props("a"));
  await wait(0);
  expect(result.current).toBe(ACCOUNT_TEXT.contradiction);
  meetNetwork.mockResolvedValue({ changed: false, contradiction: false });
  await wait(30_000);
  expect(result.current).toBeUndefined();
});

it("asks nothing while it does not watch, and stops with it", async () => {
  meetNetwork.mockResolvedValue({ changed: false, contradiction: false });
  const { rerender } = await show(props("a", { watching: false }));
  await wait(60_000);
  expect(meetNetwork).not.toHaveBeenCalled();
  await rerender(props("a"));
  await wait(0);
  expect(meetNetwork).toHaveBeenCalledTimes(1);
  await rerender(props("a", { watching: false }));
  await wait(60_000);
  expect(meetNetwork).toHaveBeenCalledTimes(1);
});

it("shows what it learned also if the page changed while it asked", async () => {
  let answer: (value: { changed: boolean; contradiction: boolean }) => void = () => undefined;
  meetNetwork.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
  meetNetwork.mockResolvedValue({ changed: false, contradiction: false });
  const { rerender } = await show(props("a", { address: "unchecked" }));
  await rerender(props("a", { address: "unchecked", watching: false }));
  await act(async () => { answer({ changed: true, contradiction: false }); });
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("finds the new address of a wallet from an earlier version once, without a network", async () => {
  addNewAccounts.mockResolvedValueOnce(true);
  const { rerender } = await show(props("a", { address: "none", watching: false }));
  await wait(0);
  expect(refresh).toHaveBeenCalledTimes(1);
  await rerender(props("a", { address: "unchecked", watching: false }));
  await wait(60_000);
  expect(addNewAccounts).toHaveBeenCalledTimes(1);
  expect(meetNetwork).not.toHaveBeenCalled();
});
