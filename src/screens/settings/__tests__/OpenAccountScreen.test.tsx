import React from "react";
import { fireEvent, render, waitFor } from "@testing-library/react-native";

const ME = "cd".repeat(32);
const mockOpen = jest.fn(), mockRefresh = jest.fn(async () => undefined), mockToast = jest.fn(), mockUpdatePrefs = jest.fn(async () => undefined);
const mockPick = jest.fn();
jest.mock("../../../lib/wallet-context", () => ({
  useWallet: () => ({
    controller: { openAccountFile: mockOpen }, refresh: mockRefresh, showToast: mockToast, updatePrefs: mockUpdatePrefs,
    state: { accounts: [{ index: 1, name: "Recovered account", publicKey: "cd".repeat(32) }] }
  })
}));
jest.mock("../../../lib/pick-wallet-backup", () => ({ pickWalletBackup: () => mockPick() }));

import { OpenAccountScreen } from "../OpenAccountScreen";

const navigation = { popToTop: jest.fn() };
const ACCOUNT_FILE = JSON.stringify({ kind: "xian-account-master-encrypted" });
async function choose(contents = ACCOUNT_FILE) {
  const screen = await render(<OpenAccountScreen {...({ navigation } as object as React.ComponentProps<typeof OpenAccountScreen>)} />);
  mockPick.mockResolvedValue({ name: "file.json", contents });
  await fireEvent.press(screen.getByRole("button", { name: "Choose backup file" }));
  await screen.findByText("file.json");
  await fireEvent.changeText(screen.getByLabelText("Its password"), "password of the file");
  await fireEvent.press(screen.getByRole("button", { name: "Open the account" }));
  return screen;
}
beforeEach(() => jest.resetAllMocks());

it("opens the account and says that its file stays important", async () => {
  mockOpen.mockResolvedValue({ publicKey: ME });
  const screen = await choose();
  expect(await screen.findByText("Your account is here")).toBeTruthy();
  expect(mockOpen).toHaveBeenCalledWith(ACCOUNT_FILE, "password of the file", "");
  expect(screen.getByText("Recovered account")).toBeTruthy();
  expect(screen.getByText(/Keep the file and its password/)).toBeTruthy();
  expect(mockRefresh).toHaveBeenCalled();
  expect(mockUpdatePrefs).toHaveBeenCalledWith({ accountFileWaits: false });
  await fireEvent.press(screen.getByRole("button", { name: "Done" }));
  expect(navigation.popToTop).toHaveBeenCalled();
});

it("asks for the address only if the file has several accounts", async () => {
  mockOpen.mockRejectedValueOnce(new Error("This file has the keys of several accounts. Enter the address of the account you mean.")).mockResolvedValue({ publicKey: ME });
  const screen = await choose();
  const address = await screen.findByLabelText("Address of the account you mean");
  expect(screen.getByRole("button", { name: "Open the account" }).props.accessibilityState.disabled).toBe(true);
  await fireEvent.changeText(address, ` ${ME} `);
  expect(mockUpdatePrefs).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole("button", { name: "Open the account" }));
  await waitFor(() => expect(mockOpen).toHaveBeenLastCalledWith(ACCOUNT_FILE, "password of the file", ME));
});

it("knows the backup of a whole wallet, which belongs elsewhere", async () => {
  mockOpen.mockRejectedValue(new Error("This file has no keys for this network."));
  const { unmount } = await choose(JSON.stringify({ kind: "xian-wallet-backup" }));
  await waitFor(() => expect(mockToast).toHaveBeenCalledWith(expect.stringMatching(/backup of a whole wallet.*Encrypted backup/), "danger"));
  await unmount();
  await choose();
  await waitFor(() => expect(mockToast).toHaveBeenLastCalledWith("This file has no keys for this network.", "danger"));
});
