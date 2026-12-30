import { beforeEach, expect, it, jest } from "@jest/globals";

const mockUnlisten = jest.fn();
let send: (links: string[]) => void;
const mockListen = jest.fn(async (listener: typeof send) => {
  send = listener;
  return mockUnlisten;
});
const mockCurrent = jest.fn(async (): Promise<string[] | null> => null);
const mockInvoke = jest.fn(async (..._args: unknown[]) => undefined);
jest.mock("@tauri-apps/plugin-deep-link", () => ({
  onOpenUrl: (listener: typeof send) => mockListen(listener),
  getCurrent: () => mockCurrent(),
}), { virtual: true });
jest.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}), { virtual: true });

import { openExternal } from "../../lib/external-link.web";
import { watchAppLinks } from "../../lib/walletconnect-platform.web";

const uri = (char: string) => `wc:${char.repeat(64)}@2?relay-protocol=irn&symKey=${"c".repeat(64)}`;
const link = (char: string) => `xianwallet://wc?uri=${encodeURIComponent(uri(char))}`;
const tick = () => new Promise(resolve => setImmediate(resolve));

beforeEach(() => {
  jest.clearAllMocks();
});

it("receives the initial request and later app links, then unsubscribes", async () => {
  mockCurrent.mockResolvedValueOnce([link("a")]);
  const arrived = jest.fn();
  const close = watchAppLinks(arrived);
  await tick();
  send([link("b")]);
  close();
  send([link("c")]);
  expect(arrived.mock.calls).toEqual([[uri("a")], [uri("b")]]);
  expect(mockUnlisten).toHaveBeenCalledTimes(1);
});

it("keeps a newer link when the startup callback replies late", async () => {
  let reply!: (links: string[]) => void;
  mockCurrent.mockReturnValueOnce(new Promise(resolve => { reply = resolve; }));
  const arrived = jest.fn();
  const stop = watchAppLinks(arrived);
  await tick();
  send([link("b")]);
  reply([link("a")]);
  await tick();
  stop();
  expect(arrived.mock.calls).toEqual([[uri("b")]]);
});

it("drops a registration that finishes after teardown", async () => {
  const arrived = jest.fn();
  watchAppLinks(arrived)();
  await tick();
  expect(mockUnlisten).toHaveBeenCalledTimes(1);
  expect(mockCurrent).not.toHaveBeenCalled();
  expect(arrived).not.toHaveBeenCalled();
});

it("accepts only WalletConnect pairing requests on the registered app route", async () => {
  const arrived = jest.fn();
  const stop = watchAppLinks(arrived);
  await tick();
  send([
    "xianwallet://",
    uri("a"),
    "xianwallet://wc?uri=file:///secrets",
    link("a").replace("xianwallet:", "https:"),
    link("a").replace("//wc", "//user@wc"),
    link("a").replace("//wc", "//other"),
    link("a").replace("//wc", "//wc/path"),
    link("a") + "&uri=ambiguous",
    link("a").replace("wc%3A", "other%3A"),
    link("a").repeat(150),
    "malformed"
  ]);
  stop();
  expect(arrived).not.toHaveBeenCalled();
});

it("resolves external links through the native command and reports browser failures without the URL", async () => {
  await openExternal("https://xian.technology");
  expect(mockInvoke).toHaveBeenCalledWith("open_external", { url: "https://xian.technology" });
  mockInvoke.mockRejectedValueOnce("launch failed");
  await expect(openExternal("file:///private")).rejects.toThrow("Could not open this link");
});
