import { act, renderHook } from "@testing-library/react-native";
import { useKeyChange, useUpgrade } from "../use-upgrade";
import type { WalletKeyChange, WalletUpgrade } from "../wallet-controller";

const account = (publicKey: string) => ({ publicKey, others: [] });
const open = (publicKey: string): WalletUpgrade =>
  ({ ...account(publicKey), state: "open", cost: "1", balance: "2", missing: null, left: "1", keys: "none" });
const getUpgrade = jest.fn();
const props = (address: string, watching = true) => ({ controller: { getUpgrade }, account: `net:${address}`, address, watching });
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

it("shows nothing of another account", async () => {
  getUpgrade.mockResolvedValue(open("b"));
  const { result, rerender } = await renderHook((p: ReturnType<typeof props>) => useUpgrade(p), { initialProps: props("a") });
  await wait(0);
  expect(result.current.upgrade).toBeNull();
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

it("waits for an answer that takes longer than the pause between two looks", async () => {
  let running = 0, most = 0;
  getUpgrade.mockImplementation(async () => {
    most = Math.max(most, ++running);
    await new Promise((done) => setTimeout(done, 7_000));
    running--;
    return open("a");
  });
  const { result, unmount } = await renderHook((p: ReturnType<typeof props>) => useUpgrade(p), { initialProps: props("a") });
  await wait(8_000);
  expect(result.current.upgrade).toEqual(open("a"));
  await wait(20_000);
  expect(most).toBe(1);
  await unmount();
  const asked = getUpgrade.mock.calls.length;
  await wait(20_000);
  expect(getUpgrade).toHaveBeenCalledTimes(asked);
});

/** Whether it is still asked after the first answer. */
async function asksOn(hook: () => unknown, ask: jest.Mock) {
  const { unmount } = await renderHook(hook);
  await wait(5_000);
  const asked = ask.mock.calls.length;
  await wait(20_000);
  await unmount();
  return ask.mock.calls.length > asked;
}

// Changed keys come back only from their file, and then the page looks by itself.
it.each([["open", true], ["sent", true], ["done", false], ["replaced", false]])("an old account that is %s: asks on is %s", async (state, on) => {
  getUpgrade.mockResolvedValue({ ...open("a"), state });
  const watched = props("a");
  expect(await asksOn(() => useUpgrade(watched), getUpgrade)).toBe(on);
});

const change = { state: "open", cost: "1", balance: "2", missing: null, left: "1", keys: "none" } as const;
it.each<[string, Partial<WalletKeyChange>, boolean]>([
  ["waits for the network", { state: "sent" }, true],
  ["waits for XIAN", { missing: "1" }, true],
  ["waits for its holder", { missing: null }, false],
  ["is over", { state: "changed", again: { ...change, missing: null } }, false],
  ["is over and waits for XIAN for the next one", { state: "from_file", again: { ...change, missing: "1" } }, true]
])("a change of keys that %s", async (_name, change, on) => {
  const getKeyChange = jest.fn(async () => ({ ...open("a"), ...change }) as WalletKeyChange);
  const watched = { ...props("a"), controller: { getKeyChange } };
  expect(await asksOn(() => useKeyChange(watched), getKeyChange)).toBe(on);
});
