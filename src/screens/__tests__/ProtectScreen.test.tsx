import React from "react";
import { Text } from "react-native";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { ACCOUNT_TEXT } from "@xian-tech/client";
import type { WalletUpgrade } from "../../lib/wallet-controller";

const account = { publicKey: "ab".repeat(32), others: [] as string[] };
type Open = Extract<WalletUpgrade, { state: "open" }>;
const open: Open = { ...account, state: "open", cost: "8.192", balance: "100", missing: null, left: "91.808", keys: "none" };

const mockController = { saveUpgradeBackup: jest.fn(), confirmUpgradeBackup: jest.fn(), sendUpgrade: jest.fn(), openChangedKeys: jest.fn() };
const mockCheck = jest.fn(async () => null);
const mockToast = jest.fn();
let mockUpgrade: WalletUpgrade | null = null, mockMissing: string | undefined;
jest.mock("../../lib/wallet-context", () => ({
  useWallet: () => ({
    upgrade: mockUpgrade, checkUpgrade: mockCheck, controller: mockController, showToast: mockToast,
    state: { missingAddress: mockMissing, accounts: [{ index: 0, name: "Account 1", publicKey: "ab".repeat(32) }] }
  })
}));
const mockSaveFile = jest.fn(async (_name: string, _contents: string) => true);
jest.mock("../../lib/private-files", () => ({ saveFile: (name: string, contents: string) => mockSaveFile(name, contents) }));
const mockPick = jest.fn();
jest.mock("../../lib/pick-wallet-backup", () => ({ pickWalletBackup: () => mockPick() }));
const mockNavigate = jest.fn();
jest.mock("@react-navigation/native", () => ({ ...jest.requireActual("@react-navigation/native"), useNavigation: () => ({ navigate: mockNavigate }) }));

import { needsReadyAccount } from "../../components/NeedsReadyAccount";
import { ProtectScreen } from "../ProtectScreen";

const navigation = { navigate: mockNavigate, popToTop: jest.fn() };
const show = (upgrade: WalletUpgrade | null) => {
  mockUpgrade = upgrade;
  return render(<ProtectScreen {...({ navigation } as object as React.ComponentProps<typeof ProtectScreen>)} />);
};
const said = (screen: Awaited<ReturnType<typeof show>>) => JSON.stringify(screen.toJSON() as object);
const disabled = (screen: Awaited<ReturnType<typeof show>>, name: string) =>
  screen.getByRole("button", { name }).props.accessibilityState?.disabled === true;
const FILE = { version: 3, kind: "xian-wallet-backup", ciphertext: "x", encryption: { algorithm: "AES-256-GCM", kdf: "PBKDF2-SHA256", iterations: 1, salt: "", iv: "" } };

beforeEach(() => jest.clearAllMocks());

it("goes through the three steps, each only after the one before", async () => {
  const screen = await show(open);
  expect(screen.getByText(/outside this phone/)).toBeTruthy();
  expect(disabled(screen, "Protect account for 8.192 XIAN")).toBe(true);
  expect(disabled(screen, "Choose the saved file")).toBe(true);
  const text = said(screen);
  for (const truth of ["8.192 XIAN", "91.808 XIAN stay", "be undone", "could do this before you", "the only way back"]) expect(text).toContain(truth);

  mockController.saveUpgradeBackup.mockResolvedValue(FILE);
  await fireEvent.changeText(screen.getByLabelText("Password for the file"), "password of the file");
  await fireEvent.changeText(screen.getByLabelText("Repeat it"), "another password");
  await fireEvent.press(screen.getByRole("button", { name: "Save backup file" }));
  await waitFor(() => expect(mockToast).toHaveBeenCalledWith("The passwords do not match.", "danger"));
  expect(mockController.saveUpgradeBackup).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText("Repeat it"), "password of the file");
  await fireEvent.press(screen.getByRole("button", { name: "Save backup file" }));
  await waitFor(() => expect(mockSaveFile).toHaveBeenCalledWith(expect.stringMatching(/^xian-wallet-new-keys-/), JSON.stringify(FILE, null, 2)));
  expect(mockController.saveUpgradeBackup).toHaveBeenCalledWith("password of the file");
  await screen.unmount();

  const second = await show({ ...open, keys: "created" });
  expect(disabled(second, "Protect account for 8.192 XIAN")).toBe(true);
  mockPick.mockResolvedValue({ name: "file.json", contents: JSON.stringify(FILE) });
  await fireEvent.changeText(second.getByLabelText("Password of the file"), "password of the file");
  await fireEvent.press(second.getByRole("button", { name: "Choose the saved file" }));
  await waitFor(() => expect(mockController.confirmUpgradeBackup).toHaveBeenCalledWith(FILE, "password of the file"));
  await second.unmount();

  const third = await show({ ...open, keys: "saved" });
  await fireEvent.press(third.getByRole("button", { name: "Protect account for 8.192 XIAN" }));
  await waitFor(() => expect(mockController.sendUpgrade).toHaveBeenCalledWith("8.192"));
  expect(mockCheck).toHaveBeenCalled();
});

it("shows what the network said to the last try", async () => {
  expect(said(await show({ ...open, keys: "saved", error: "The network refused the transaction" }))).toContain("The network refused the transaction");
});

it("says how much is missing, with the address to send it to and no step", async () => {
  const screen = await show({ ...open, balance: "3", missing: "5.192", left: null });
  expect(said(screen)).toContain("Get 5.192 XIAN");
  expect(screen.queryByRole("button", { name: /Protect account|Save backup/ })).toBeNull();
});

it.each(["none", "done", "unlisted", "closed", "sent"] as const)("offers no step to an account that is %s", async (state) => {
  const screen = await show({ ...account, state, others: state === "done" ? ["Savings"] : [] });
  expect(screen.queryByRole("button", { name: /Protect account|Save backup/ })).toBeNull();
  if (state === "done") expect(said(screen)).toContain("Savings");
  if (state === "sent") expect(said(screen)).toContain("nothing gets lost");
});

it.each([["replaced", "If it wasn't you"], ["elsewhere", "only that person"]] as const)("opens the file where the keys were changed: %s", async (state, truth) => {
  const screen = await show({ ...account, state });
  expect(said(screen)).toContain(truth);
  expect(disabled(screen, "Choose the backup file")).toBe(true);
  mockPick.mockResolvedValue({ name: "file.json", contents: "{}" });
  await fireEvent.changeText(screen.getByLabelText("Password of the file"), "password of the file");
  await fireEvent.press(screen.getByRole("button", { name: "Choose the backup file" }));
  await waitFor(() => expect(mockController.openChangedKeys).toHaveBeenCalledWith("{}", "password of the file"));
  expect(mockCheck).toHaveBeenCalled();
});

it("uses no technical words", async () => {
  const states: WalletUpgrade[] = [open, { ...open, keys: "saved" }, { ...open, missing: "1", left: null },
    ...(["none", "done", "elsewhere", "unlisted", "closed", "sent"] as const).map((state) => ({ ...account, state }))];
  for (const state of states) {
    const screen = await show(state);
    expect(said(screen)).not.toMatch(/enrol|ML-DSA|legacy|hybrid|chi\b/i);
    await screen.unmount();
  }
});

it("puts the reason in place of a page that needs the new keys, and the page back afterwards", async () => {
  const Page = needsReadyAccount(() => <Text>the form</Text>);
  mockUpgrade = open;
  const screen = await render(<Page />);
  expect(screen.queryByText("the form")).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Protect your account" }));
  expect(mockNavigate).toHaveBeenCalledWith("Protect");
  for (const upgrade of [null, { ...account, state: "none" }, { ...account, state: "done" }] as const) {
    mockUpgrade = upgrade;
    await act(async () => { await screen.rerender(<Page />); });
    expect(screen.getByText("the form")).toBeTruthy();
  }
  for (const state of ["replaced", "elsewhere"] as const) {
    mockUpgrade = { ...account, state };
    await act(async () => { await screen.rerender(<Page />); });
    mockNavigate.mockClear();
    await fireEvent.press(screen.getByRole("button", { name: "Open the backup file" }));
    expect(mockNavigate).toHaveBeenCalledWith("Protect");
  }
  mockMissing = ACCOUNT_TEXT.waiting;
  await act(async () => { await screen.rerender(<Page />); });
  expect(screen.queryByText("the form")).toBeNull();
  expect(screen.getByText(ACCOUNT_TEXT.waiting)).toBeTruthy();
  mockMissing = undefined;
  mockUpgrade = { ...account, state: "closed" };
  await act(async () => { await screen.rerender(<Page />); });
  expect(screen.queryByRole("button")).toBeNull();
});
