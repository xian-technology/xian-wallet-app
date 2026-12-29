import React, { useRef, useState } from "react";
import { Linking } from "react-native";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { XIAN_APP_ADDRESSES } from "@xian-tech/client";

const mockUseWallet = jest.fn() as jest.Mock;
const mockPairWalletConnectUri = jest.fn() as jest.Mock;
const mockDisconnect = jest.fn() as jest.Mock;
const mockGetWalletConnectState = jest.fn() as jest.Mock;
const mockUseCameraPermissions = jest.fn() as jest.Mock;
const mockRemovePolicy = jest.fn(async (_id: string) => undefined);

jest.mock("../../lib/wallet-context", () => ({ useWallet: () => mockUseWallet() }));
jest.mock("../../lib/storage", () => ({ removeTrustedDappPolicy: (id: string) => mockRemovePolicy(id) }));
jest.mock("expo-camera", () => {
  const React = require("react");
  return {
    CameraView: (props: Record<string, unknown>) => React.createElement("CameraView", { testID: "camera", ...props }),
    useCameraPermissions: () => mockUseCameraPermissions(),
  };
});
jest.mock("../../lib/walletconnect", () => ({
  disconnectWalletConnectSession: (topic: string) => mockDisconnect(topic),
  extractWalletConnectUri: (value: string) => value.trim().startsWith("wc:") ? value.trim() : null,
  getWalletConnectState: () => mockGetWalletConnectState(),
  initializeWalletConnect: jest.fn(async () => undefined),
  pairWalletConnectUri: (uri: string) => mockPairWalletConnectUri(uri),
  subscribeWalletConnect: jest.fn(() => () => undefined),
}));

import { AppsScreen } from "../AppsScreen";

const SWAP = "https://swap.example";
Object.assign(XIAN_APP_ADDRESSES, { "test-chain": { snakx: SWAP, dao: "https://dao.example", hub: "https://hub.example" } });

type Options = { headerRight?: (props: object) => React.ReactNode };
/** The page under its header, as the tabs show it. */
function Page() {
  const [options, setOptions] = useState<Options>({});
  const navigation = useRef({ setOptions }).current;
  return <>{options.headerRight?.({})}<AppsScreen {...({ navigation } as unknown as React.ComponentProps<typeof AppsScreen>)} /></>;
}

const showToast = jest.fn();
const refresh = jest.fn(async () => undefined);
const askForCamera = jest.fn(async () => ({ granted: true }));
const openUrl = jest.spyOn(Linking, "openURL");
const wallet = (state: object = {}) => mockUseWallet.mockReturnValue({
  state: { trustedDappPolicies: [], accounts: [], knownChainId: "test-chain", ...state }, refresh, showToast
});
const sessions = (...list: object[]) => mockGetWalletConnectState.mockImplementation(() => ({ configured: true, sessions: list, proposals: [], requests: [] }));
const swap = { topic: "topic-1", name: "Swap", url: SWAP };
const site = (name: string) => ({ topic: name, name: `Site ${name}`, url: `https://${name}.example` });

beforeEach(() => {
  jest.clearAllMocks();
  sessions();
  wallet();
  openUrl.mockResolvedValue(true);
  mockUseCameraPermissions.mockReturnValue([{ granted: true }, askForCamera]);
  mockPairWalletConnectUri.mockImplementation(async () => undefined);
  mockDisconnect.mockImplementation(async () => undefined);
});

describe("the Apps page", () => {
  it("offers the apps of the network and opens them", async () => {
    const screen = await render(<Page />);
    expect(screen.getAllByRole("header").map((header) => header.props.children)).toEqual(["Xian apps", "For developers"]);
    expect(screen.getByText("Trade tokens")).toBeTruthy();
    expect(screen.queryByLabelText(/^Manage/)).toBeNull();
    await fireEvent.press(screen.getByText("Xian DAO"));
    expect(openUrl).toHaveBeenCalledWith("https://dao.example");
  });

  it("says so when the phone cannot open an app", async () => {
    openUrl.mockRejectedValue(new Error("No browser."));
    const screen = await render(<Page />);
    await fireEvent.press(screen.getByText("Xian DAO"));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith("No browser.", "danger"));
  });

  it("moves an app up when it is connected, the newest first", async () => {
    sessions({ ...swap, connectedAt: 1 }, { ...site("lab"), connectedAt: 2 });
    const screen = await render(<Page />);
    expect(screen.getAllByLabelText(/^Manage/).map((button) => button.props.accessibilityLabel)).toEqual(["Manage Site lab", "Manage SnakX"]);
    expect(screen.getAllByText("SnakX")).toHaveLength(1);
    expect(screen.queryByText("Trade tokens")).toBeNull();
    await fireEvent.press(screen.getByText("Site lab"));
    expect(openUrl).toHaveBeenCalledWith("https://lab.example");
  });

  it("opens nothing for a site that gave no web address", async () => {
    sessions({ topic: "x", name: "Odd", url: "other-app://pay" });
    const screen = await render(<Page />);
    await fireEvent.press(screen.getByText("Odd"));
    expect(openUrl).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText("Manage Odd"));
    expect(screen.getByText("Disconnect")).toBeTruthy();
    expect(screen.queryByText("Open")).toBeNull();
  });

  it("shows the icon a site sent, and its letter until then", async () => {
    sessions({ ...site("lab"), icon: "https://lab.example/icon.png" });
    const screen = await render(<Page />);
    expect(screen.getByText("S")).toBeTruthy();
    expect(screen.getByTestId("logo-image", { includeHiddenElements: true }).props.source).toEqual({ uri: "https://lab.example/icon.png" });
  });

  it("stays short with many connections, until all are asked for", async () => {
    sessions(site("a"), site("b"), site("c"), site("d"));
    const screen = await render(<Page />);
    expect(screen.getAllByLabelText(/^Manage/)).toHaveLength(3);
    await fireEvent.press(screen.getByText("Show all 4"));
    expect(screen.getAllByLabelText(/^Manage/)).toHaveLength(4);
    await fireEvent.press(screen.getByText("Show fewer"));
    expect(screen.getAllByLabelText(/^Manage/)).toHaveLength(3);
  });

  it("offers no more when all connections are there already", async () => {
    sessions(site("a"), site("b"), site("c"));
    const screen = await render(<Page />);
    expect(screen.getAllByLabelText(/^Manage/)).toHaveLength(3);
    expect(screen.queryByText(/^Show /)).toBeNull();
  });

  it("names a site without a name by its address, once", async () => {
    sessions({ topic: "x", name: "", url: "https://bare.example" });
    const screen = await render(<Page />);
    expect(screen.getAllByText("bare.example")).toHaveLength(1);
  });

  it("tells two connections of one site apart by their time", async () => {
    const at = (hour: number) => new Date(new Date().setHours(hour, 5, 0, 0)).getTime();
    const time = (hour: number) => new Date(at(hour)).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
    sessions({ ...swap, connectedAt: at(1) }, { ...swap, topic: "topic-2", connectedAt: at(2) }, { ...site("lab"), connectedAt: at(3) });
    const screen = await render(<Page />);
    expect(screen.getByText(`swap.example · Today, ${time(1)}`)).toBeTruthy();
    expect(screen.getByText(`swap.example · Today, ${time(2)}`)).toBeTruthy();
    expect(screen.getByText("lab.example")).toBeTruthy();
  });

  it("says why it is empty", async () => {
    wallet({ knownChainId: "other" });
    const screen = await render(<Page />);
    expect(screen.getByText("No apps on this network yet")).toBeTruthy();
    wallet({ knownChainId: undefined });
    await screen.rerender(<Page />);
    expect(screen.getByText(/has to reach this network once/)).toBeTruthy();
  });

  it("offers no scanning when the build cannot connect to apps", async () => {
    mockGetWalletConnectState.mockImplementation(() => ({ configured: false, proposals: [], requests: [], sessions: [] }));
    const screen = await render(<Page />);
    expect(screen.getByText(/This build cannot connect to apps/)).toBeTruthy();
    expect(screen.queryByText("Scan code")).toBeNull();
    expect(screen.getByText("SnakX")).toBeTruthy();
  });
});

describe("the sheet of a connected app", () => {
  const openSheet = async (name = "SnakX") => {
    const screen = await render(<Page />);
    await fireEvent.press(screen.getByLabelText(`Manage ${name}`));
    return screen;
  };

  it("says what the app may do, opens it and ends the connection", async () => {
    sessions({ ...swap, connectedAt: Date.now() });
    const screen = await openSheet();
    expect(screen.getByText("See your address")).toBeTruthy();
    expect(screen.getByText(/^Connected: Today, /)).toBeTruthy();
    expect(screen.getByText("You approve every request.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Open"));
    expect(openUrl).toHaveBeenCalledWith(SWAP);
    // The app asks for signatures next, and nothing should lie over the page then.
    await waitFor(() => expect(screen.queryByText("What it may do")).toBeNull());

    await fireEvent.press(screen.getByLabelText("Manage SnakX"));
    mockDisconnect.mockImplementation(async () => sessions());
    await fireEvent.press(screen.getByText("Disconnect"));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith("Disconnected SnakX.", "success"));
    expect(mockDisconnect).toHaveBeenCalledWith("topic-1");
    expect(screen.queryByText("What it may do")).toBeNull();
    expect(screen.getByText("Trade tokens")).toBeTruthy();
  });

  it("stays and says why when the connection could not be ended", async () => {
    sessions(swap);
    mockDisconnect.mockImplementation(async () => { throw new Error("No internet."); });
    const screen = await openSheet();
    await fireEvent.press(screen.getByText("Disconnect"));
    await waitFor(() => expect(screen.getByText("No internet.")).toBeTruthy());
    expect(screen.getByText("What it may do")).toBeTruthy();
  });

  it("says in the sheet, where it can be seen, that the app did not open", async () => {
    sessions(swap);
    openUrl.mockRejectedValue(new Error("No browser."));
    const screen = await openSheet();
    await fireEvent.press(screen.getByText("Open"));
    await waitFor(() => expect(screen.getByText("No browser.")).toBeTruthy());
    expect(showToast).not.toHaveBeenCalled();
  });

  it("lists what the app runs without asking, and takes it back", async () => {
    sessions(swap);
    const rule = { id: "a", origin: "wc:topic-1", methods: ["xian_sendCall"], chainId: "test-chain", contract: "currency", function: "transfer", argumentScope: "any" };
    const accounts = [{ index: 0, name: "Savings", publicKey: "a1" }, { index: 1, name: "Daily", publicKey: "a2" }];
    wallet({ accounts, trustedDappPolicies: [{ ...rule, account: "a2" }, { ...rule, id: "b", origin: "wc:other", contract: "con_other" }] });
    const screen = await openSheet();
    expect(screen.getByText("You approve every request, except these:")).toBeTruthy();
    expect(screen.getByText("Runs currency.transfer without asking")).toBeTruthy();
    expect(screen.getByText(/With Daily/)).toBeTruthy();
    expect(screen.queryByText(/con_other/)).toBeNull();
    await fireEvent.press(screen.getByText("Revoke"));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(mockRemovePolicy).toHaveBeenCalledWith("a");
  });
});

describe("ending all connections", () => {
  it("is offered for several apps and happens after a yes", async () => {
    sessions(swap, site("lab"));
    const screen = await render(<Page />);
    await fireEvent.press(screen.getByText("Disconnect all"));
    expect(screen.getByText("Disconnect all apps?")).toBeTruthy();
    expect(mockDisconnect).not.toHaveBeenCalled();
    await fireEvent.press(screen.getAllByText("Disconnect all").at(-1)!);
    await waitFor(() => expect(showToast).toHaveBeenCalledWith("Disconnected all apps.", "success"));
    expect(mockDisconnect.mock.calls.flat().sort()).toEqual(["lab", "topic-1"]);
  });

  it("is not offered for a single app", async () => {
    sessions(swap);
    const screen = await render(<Page />);
    expect(screen.queryByText("Disconnect all")).toBeNull();
  });

  it("goes on after one that fails, and says so", async () => {
    sessions(swap, site("lab"));
    mockDisconnect.mockImplementation(async (topic) => { if (topic === "topic-1") throw new Error("No internet."); });
    const screen = await render(<Page />);
    await fireEvent.press(screen.getByText("Disconnect all"));
    await fireEvent.press(screen.getAllByText("Disconnect all").at(-1)!);
    await waitFor(() => expect(showToast).toHaveBeenCalledWith("No internet.", "danger"));
    expect(mockDisconnect).toHaveBeenCalledTimes(2);
  });
});

describe("connecting by code", () => {
  const openScanner = async () => {
    const screen = await render(<Page />);
    await fireEvent.press(await screen.findByText("Scan code"));
    return screen;
  };

  it("pairs with the code the camera sees", async () => {
    const screen = await openScanner();
    await fireEvent(screen.getByTestId("camera"), "barcodeScanned", { data: "wc:scanned@2" });
    expect(mockPairWalletConnectUri).toHaveBeenCalledWith("wc:scanned@2");
    await waitFor(() => expect(screen.queryByTestId("camera")).toBeNull());
  });

  it("keeps looking after a code that is none, and says so", async () => {
    const screen = await openScanner();
    await fireEvent(screen.getByTestId("camera"), "barcodeScanned", { data: "https://menu.example" });
    await waitFor(() => expect(screen.getByText("No WalletConnect URI found.")).toBeTruthy());
    expect(screen.getByTestId("camera")).toBeTruthy();
    expect(mockPairWalletConnectUri).not.toHaveBeenCalled();
  });

  it("takes a pasted URI, also when the camera is refused", async () => {
    mockUseCameraPermissions.mockReturnValue([{ granted: false, status: "undetermined" }, askForCamera]);
    const screen = await openScanner();
    expect(askForCamera).toHaveBeenCalledTimes(1);
    // The phone still asks.
    expect(screen.queryByText("The wallet may not use the camera.")).toBeNull();
    mockUseCameraPermissions.mockReturnValue([{ granted: false, status: "denied" }, askForCamera]);
    await screen.rerender(<Page />);
    expect(askForCamera).toHaveBeenCalledTimes(1);
    expect(screen.getByText("The wallet may not use the camera.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Paste WalletConnect URI"));
    await fireEvent.changeText(screen.getByPlaceholderText("wc:..."), "wc:test-topic@2");
    await fireEvent.press(screen.getByText("Pair"));
    expect(mockPairWalletConnectUri).toHaveBeenCalledWith("wc:test-topic@2");
    await waitFor(() => expect(screen.queryByPlaceholderText("wc:...")).toBeNull());
  });

  it("keeps the URI for another try when pairing fails", async () => {
    mockPairWalletConnectUri.mockImplementation(async () => { throw new Error("The code has expired."); });
    const screen = await openScanner();
    await fireEvent.press(screen.getByText("Paste WalletConnect URI"));
    await fireEvent.changeText(screen.getByPlaceholderText("wc:..."), "wc:old-topic@2");
    await fireEvent.press(screen.getByText("Pair"));
    await waitFor(() => expect(screen.getByText("The code has expired.")).toBeTruthy());
    expect(screen.getByPlaceholderText("wc:...").props.value).toBe("wc:old-topic@2");
  });

  it("forgets what was typed when it is closed", async () => {
    const screen = await openScanner();
    await fireEvent.press(screen.getByText("Paste WalletConnect URI"));
    await fireEvent.changeText(screen.getByPlaceholderText("wc:..."), "wc:old-topic@2");
    await fireEvent.press(screen.getByLabelText("Close"));
    expect(screen.queryByPlaceholderText("wc:...")).toBeNull();
    await fireEvent.press(screen.getByText("Scan code"));
    await fireEvent.press(screen.getByText("Paste WalletConnect URI"));
    expect(screen.getByPlaceholderText("wc:...").props.value).toBe("");
  });
});
