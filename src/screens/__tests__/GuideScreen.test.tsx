import React from "react";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { EMPTY_NETWORK } from "../../components/NetworkFields";
import type { NetworkStatus } from "../../lib/use-network-status";
import type { WalletUpgrade } from "../../lib/wallet-controller";

const local = { id: "xian-local", name: "Local node", rpcUrl: "http://127.0.0.1:26657", builtin: true };
const me = { publicKey: "ab".repeat(32), others: [] as string[] };
const start = {
  networkStatus: "checking" as NetworkStatus, upgrade: null as WalletUpgrade | null,
  state: { activeNetworkId: local.id, networkPresets: [local] as object[], missingAddress: undefined as string | undefined },
  prefs: { afterSetup: "created" as "created" | "restored" | null, accountFileWaits: false }
};
let mockWallet = start;
const mockUpdatePrefs = jest.fn(async () => undefined), mockRefresh = jest.fn(async () => undefined), mockToast = jest.fn();
jest.mock("../../lib/wallet-context", () => ({
  useWallet: () => ({ ...mockWallet, updatePrefs: mockUpdatePrefs, refresh: mockRefresh, showToast: mockToast })
}));
let mockStored: Record<string, unknown>;
jest.mock("../../lib/storage", () => ({
  updateWalletState: async (update: (state: object) => Record<string, unknown>) => (mockStored = update(mockStored))
}));

import { GuideScreen } from "../GuideScreen";

const navigation = { reset: jest.fn() };
const page = () => <GuideScreen {...({ navigation } as object as React.ComponentProps<typeof GuideScreen>)} />;
type Shown = Awaited<ReturnType<typeof render>>;
const now = async (screen: Shown, change: Partial<typeof start>) => {
  mockWallet = { ...mockWallet, ...change };
  await act(async () => { await screen.rerender(page()); });
};
const leftFor = (...names: string[]) => {
  expect(navigation.reset.mock.calls).toEqual([[{ index: names.length - 1, routes: names.map((name) => ({ name })) }]]);
  expect(mockUpdatePrefs).toHaveBeenCalledWith({ afterSetup: null });
};

beforeEach(() => {
  jest.clearAllMocks();
  mockWallet = start;
  mockStored = { activeNetworkId: local.id, rpcUrl: local.rpcUrl, networkPresets: [local] };
});

it("goes straight to the wallet if the network answers", async () => {
  const screen = await render(page());
  expect(screen.queryByText("Connect to a network")).toBeNull();
  expect(navigation.reset).not.toHaveBeenCalled();
  await now(screen, { networkStatus: "ready" });
  leftFor("Main");
});

it("asks for a node, says why one didn't work and goes on once it answers", async () => {
  mockWallet = { ...start, networkStatus: "unreachable" };
  const screen = await render(page());
  expect(screen.getByText("Connect to a network")).toBeTruthy();
  expect(screen.getByLabelText("Chain ID")).toBeTruthy();
  await fireEvent.press(screen.getByText("Connect"));
  expect(await screen.findByText(/Enter the full address of a node/)).toBeTruthy();

  await fireEvent.changeText(screen.getByLabelText("Node address"), " https://node.example/ ");
  await fireEvent.press(screen.getByText("Connect"));
  expect(await screen.findByText(/enter the expected chain ID/)).toBeTruthy();
  expect(mockRefresh).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText("Chain ID"), " local-2 ");
  await fireEvent.press(screen.getByText("Connect"));
  await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
  expect(mockStored).toMatchObject({ rpcUrl: "https://node.example/", networkPresets: [local, { name: "node.example", chainId: "local-2", rpcUrl: "https://node.example/" }] });
  const { activeNetworkId, networkPresets } = mockStored as unknown as typeof start.state;

  await now(screen, { networkStatus: "checking", state: { ...start.state, activeNetworkId, networkPresets } });
  expect(screen.getByLabelText("Node address").props.value).toBe(" https://node.example/ ");
  expect(screen.queryByText(/No answer/)).toBeNull();
  await now(screen, { networkStatus: "unreachable" });
  expect(screen.getByText("No answer from this address. Check it and try again.")).toBeTruthy();
  await now(screen, { networkStatus: "mismatch" });
  expect(screen.getByText("This node belongs to another network than the chain ID says.")).toBeTruthy();

  // A second try corrects the same network.
  await fireEvent.changeText(screen.getByLabelText("Chain ID"), "local-2");
  await fireEvent.changeText(screen.getByLabelText("Node address"), "https://right.example");
  await fireEvent.press(screen.getByText("Connect"));
  await waitFor(() => expect(mockStored).toMatchObject({ activeNetworkId, rpcUrl: "https://right.example" }));
  expect(mockStored.networkPresets).toHaveLength(2);
  await now(screen, { networkStatus: "ready" });
  leftFor("Main");
  expect(mockToast).toHaveBeenCalledWith("Connected.", "success");
});

it("shows the address again that didn't answer before the app was closed, and can wait", async () => {
  const own = { ...EMPTY_NETWORK, id: "custom-1", name: "node.example", rpcUrl: "https://node.example" };
  mockWallet = { ...start, networkStatus: "unreachable", state: { ...start.state, activeNetworkId: own.id, networkPresets: [local, own] } };
  const screen = await render(page());
  expect(screen.getByLabelText("Node address").props.value).toBe("https://node.example");
  // Its name came from the address, so it goes with it.
  mockStored = { activeNetworkId: own.id, rpcUrl: own.rpcUrl, networkPresets: [local, own] };
  await fireEvent.changeText(screen.getByLabelText("Chain ID"), "local-2");
  await fireEvent.changeText(screen.getByLabelText("Node address"), "https://right.example");
  await fireEvent.press(screen.getByText("Connect"));
  await waitFor(() => expect(mockStored.networkPresets).toEqual([local, expect.objectContaining({ id: own.id, name: "right.example", rpcUrl: "https://right.example" })]));
  await fireEvent.press(screen.getByText("Later"));
  leftFor("Main");
});

it("leads on to the file of an account that waits", async () => {
  mockWallet = { ...start, networkStatus: "ready", prefs: { afterSetup: "created", accountFileWaits: true } };
  await render(page());
  leftFor("Main", "OpenAccount");
});

it.each([
  [{ state: "open", cost: "8", balance: "100", missing: null, left: "92", keys: "none" }, "Protect your account", "Later"],
  [{ state: "replaced" }, "Open the backup file", "Later"],
  [{ state: "elsewhere" }, "Open the backup file", "Later"],
  [{ state: "closed" }, null, "Go on"]
] as const)("says after a restore what the account needs: %j", async (status, way, later) => {
  mockWallet = { ...start, prefs: { afterSetup: "restored", accountFileWaits: false } };
  const screen = await render(page());
  await now(screen, { networkStatus: "ready" });
  // The answer about the account comes a moment later.
  expect(navigation.reset).not.toHaveBeenCalled();
  await now(screen, { upgrade: { ...me, ...status } as WalletUpgrade });
  await fireEvent.press(screen.getByRole("button", { name: way ?? later }));
  if (way) {
    leftFor("Main", "Protect");
    navigation.reset.mockClear();
    await fireEvent.press(screen.getByRole("button", { name: later }));
  }
  leftFor("Main");
});

it.each(["none", "done"] as const)("goes to the wallet after a restore if the account is ready (%s)", async (state) => {
  mockWallet = { ...start, networkStatus: "ready", upgrade: { ...me, state }, prefs: { afterSetup: "restored", accountFileWaits: false } };
  await render(page());
  leftFor("Main");
});

it("does not wait forever for an answer about the account", async () => {
  jest.useFakeTimers();
  try {
    mockWallet = { ...start, networkStatus: "ready", prefs: { afterSetup: "restored", accountFileWaits: false } };
    await render(page());
    await act(async () => { await jest.advanceTimersByTimeAsync(9_000); });
    expect(navigation.reset).not.toHaveBeenCalled();
    await act(async () => { await jest.advanceTimersByTimeAsync(2_000); });
    leftFor("Main");
  } finally {
    jest.useRealTimers();
  }
});
