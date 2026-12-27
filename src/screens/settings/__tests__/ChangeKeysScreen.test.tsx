import React from "react";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import type { WalletKeyChange } from "../../../lib/wallet-controller";

const me = { publicKey: "cd".repeat(32) };
type Open = Extract<WalletKeyChange, { state: "open" }>;
const open: Open = { ...me, state: "open", cost: "8.192", balance: "20", missing: null, left: "11.808", keys: "none" };

const mockController = { getKeyChange: jest.fn(), saveKeyChangeBackup: jest.fn(), confirmKeyChange: jest.fn(), sendKeyChange: jest.fn(), openChangedKeys: jest.fn() };
const mockCheckUpgrade = jest.fn(async () => null);
const mockToast = jest.fn();
jest.mock("../../../lib/wallet-context", () => ({
  useWallet: () => ({
    controller: mockController, checkUpgrade: mockCheckUpgrade, showToast: mockToast,
    state: { publicKey: "cd".repeat(32), accounts: [{ index: 0, name: "Savings", publicKey: "cd".repeat(32) }] }
  })
}));
const mockSaveFile = jest.fn(async (_name: string, _contents: string) => true);
jest.mock("../../../lib/private-files", () => ({ saveFile: (name: string, contents: string) => mockSaveFile(name, contents) }));
const mockPick = jest.fn();
jest.mock("../../../lib/pick-wallet-backup", () => ({ pickWalletBackup: () => mockPick() }));

import { ChangeKeysScreen } from "../ChangeKeysScreen";

const navigation = { navigate: jest.fn(), popToTop: jest.fn() };
const show = async (change: WalletKeyChange) => {
  mockController.getKeyChange.mockResolvedValue(change);
  const screen = await render(<ChangeKeysScreen {...({ navigation } as object as React.ComponentProps<typeof ChangeKeysScreen>)} />);
  await screen.findByText("Savings");
  return screen;
};
type Shown = Awaited<ReturnType<typeof show>>;
const said = (screen: Shown) => JSON.stringify(screen.toJSON() as object);
const button = (screen: Shown, name: string) => screen.getByRole("button", { name });
const disabled = (screen: Shown, name: string) => button(screen, name).props.accessibilityState?.disabled === true;

beforeEach(() => jest.clearAllMocks());

it("recommends a new wallet first and then goes through the three steps", async () => {
  const screen = await show(open);
  const text = said(screen);
  expect(text).toMatch(/the safe way is a new wallet: create one and send everything there/);
  expect(text).toContain("All other accounts of the same recovery phrase stay open to whoever knows it");
  for (const truth of ["11.808 XIAN stay", "be undone", "the only way back", "recovery phrase no longer opens it"]) expect(text).toContain(truth);
  expect(text).not.toMatch(/old network|old private key/);
  expect(disabled(screen, "Change keys for 8.192 XIAN")).toBe(true);

  mockController.saveKeyChangeBackup.mockResolvedValue("the master file");
  await fireEvent.changeText(screen.getByLabelText("Password for the file"), "password of the file");
  await fireEvent.changeText(screen.getByLabelText("Repeat it"), "password of the file");
  await fireEvent.press(button(screen, "Save backup file"));
  await waitFor(() => expect(mockSaveFile).toHaveBeenCalledWith(expect.stringMatching(/^xian-wallet-new-keys-/), "the master file"));
  await screen.unmount();

  const second = await show({ ...open, keys: "created" });
  mockPick.mockResolvedValue({ name: "file.json", contents: "the master file" });
  await fireEvent.changeText(second.getByLabelText("Password of the file"), "password of the file");
  await fireEvent.press(button(second, "Choose the saved file"));
  await waitFor(() => expect(mockController.confirmKeyChange).toHaveBeenCalledWith("the master file", "password of the file"));
  await second.unmount();

  const third = await show({ ...open, keys: "saved" });
  mockController.getKeyChange.mockResolvedValue({ ...me, state: "sent" });
  await fireEvent.press(button(third, "Change keys for 8.192 XIAN"));
  await waitFor(() => expect(mockController.sendKeyChange).toHaveBeenCalledWith("8.192"));
  // The home page has to know that the account waits.
  expect(mockCheckUpgrade).toHaveBeenCalled();
});

it("goes on by itself while the network decides", async () => {
  jest.useFakeTimers();
  try {
    mockController.getKeyChange.mockResolvedValue({ ...me, state: "sent" });
    const screen = await render(<ChangeKeysScreen {...({ navigation } as object as React.ComponentProps<typeof ChangeKeysScreen>)} />);
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });
    expect(said(screen)).toContain("nothing gets lost");
    mockController.getKeyChange.mockResolvedValue({ ...me, state: "changed" });
    await act(async () => { await jest.advanceTimersByTimeAsync(5_000); });
    expect(said(screen)).toContain("recovery phrase alone doesn't open it");
    const asked = mockController.getKeyChange.mock.calls.length;
    await act(async () => { await jest.advanceTimersByTimeAsync(20_000); });
    expect(mockController.getKeyChange).toHaveBeenCalledTimes(asked);
  } finally {
    jest.useRealTimers();
  }
});

it("has an answer for every account that can't", async () => {
  const cases: Array<[WalletKeyChange, RegExp]> = [
    [{ ...me, state: "unused" }, /never sent anything.*create a new wallet and send everything there/],
    [{ ...me, state: "not_from_phrase" }, /needs? its backup file/],
    [{ ...open, balance: "3", missing: "5.192", left: null }, /Get 5.192 XIAN/]
  ];
  for (const [change, words] of cases) {
    const screen = await show(change);
    expect(said(screen)).toMatch(words);
    expect(screen.queryByRole("button", { name: /Change keys for|Save backup/ })).toBeNull();
    expect(said(screen).replaceAll("Hybrid account keys", "")).not.toMatch(/rotat|epoch|master|policy|legacy|hybrid|chi\b/i);
    await screen.unmount();
  }
});

it("leads on to the change with a file", async () => {
  const screen = await show({ ...me, state: "changed" });
  await fireEvent.press(button(screen, "Hybrid account keys"));
  expect(navigation.navigate).toHaveBeenCalledWith("HybridKeys");
});

it("opens the file where the keys were changed", async () => {
  const screen = await show({ ...me, state: "replaced" });
  mockPick.mockResolvedValue({ name: "file.json", contents: "{}" });
  await fireEvent.changeText(screen.getByLabelText("Password of the file"), "password of the file");
  await fireEvent.press(button(screen, "Choose the backup file"));
  await waitFor(() => expect(mockController.openChangedKeys).toHaveBeenCalledWith("{}", "password of the file"));
});
