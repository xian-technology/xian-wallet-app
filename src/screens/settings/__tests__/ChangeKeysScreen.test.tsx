import React from "react";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import type { WalletKeyChange } from "../../../lib/wallet-controller";

const me = { publicKey: "cd".repeat(32) };
type Open = Extract<WalletKeyChange, { state: "open" }>;
const again = { state: "open", cost: "8.192", balance: "20", missing: null, left: "11.808", keys: "none" } as const;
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
  await waitFor(() => expect(mockController.sendKeyChange).toHaveBeenCalledWith("8.192", undefined));
  // The home page has to know that the account waits.
  expect(mockCheckUpgrade).toHaveBeenCalled();
});

it("says why nothing seems to happen while the phone signs", async () => {
  const screen = await show({ ...open, keys: "saved" });
  expect(said(screen)).not.toContain("a minute or two");
  mockController.sendKeyChange.mockReturnValueOnce(new Promise(() => undefined));
  await fireEvent.press(button(screen, "Change keys for 8.192 XIAN"));
  await waitFor(() => expect(said(screen)).toContain("This can take a minute or two. Keep the wallet open."));
});

it("goes on by itself while the network decides", async () => {
  jest.useFakeTimers();
  try {
    mockController.getKeyChange.mockResolvedValue({ ...me, state: "sent" });
    const screen = await render(<ChangeKeysScreen {...({ navigation } as object as React.ComponentProps<typeof ChangeKeysScreen>)} />);
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });
    expect(said(screen)).toContain("nothing gets lost");
    mockController.getKeyChange.mockResolvedValue({ ...me, state: "changed", again });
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
    [{ ...me, state: "not_from_phrase" }, /can't be changed here/],
    [{ ...open, balance: "3", missing: "5.192", left: null }, /Get 5.192 XIAN/]
  ];
  for (const [change, words] of cases) {
    const screen = await show(change);
    expect(said(screen)).toMatch(words);
    expect(screen.queryByRole("button", { name: /Change keys for|Save backup/ })).toBeNull();
    expect(said(screen)).not.toMatch(/rotat|epoch|master|policy|legacy|hybrid|chi\b/i);
    await screen.unmount();
  }
});

it("changes the keys again with the backup file from before", async () => {
  const screen = await show({ ...me, state: "changed", again });
  expect(said(screen)).toContain("This account has other keys");
  expect(screen.queryByText("Save your backup")).toBeNull();
  await fireEvent.press(button(screen, "Change them again"));
  expect(said(screen)).toContain("the backup file from before no longer opens it");
  expect(disabled(screen, "Change keys for 8.192 XIAN")).toBe(true);
  await screen.unmount();

  // The keys wait: no need to begin again.
  const last = await show({ ...me, state: "changed", again: { ...again, keys: "saved" }, error: "The network refused it." });
  expect(said(last)).toContain("The network refused it.");
  expect(disabled(last, "Change keys for 8.192 XIAN")).toBe(true);
  mockPick.mockResolvedValue({ name: "before.json", contents: "the old file" });
  await fireEvent.press(button(last, "Choose the file from before"));
  await last.findByText("before.json");
  expect(disabled(last, "Change keys for 8.192 XIAN")).toBe(true);
  await fireEvent.changeText(last.getByLabelText("Its password"), "old password");
  mockController.getKeyChange.mockResolvedValue({ ...me, state: "changed", again });
  await fireEvent.press(button(last, "Change keys for 8.192 XIAN"));
  await waitFor(() => expect(mockController.sendKeyChange).toHaveBeenCalledWith("8.192", { file: "the old file", password: "old password" }));
  // The network may be done before the wallet looks.
  expect(await last.findByText("Your account has its new keys")).toBeTruthy();
  expect(said(last)).toContain("Your recovery phrase alone and older files don");
  await fireEvent.press(button(last, "Done"));
  expect(navigation.popToTop).toHaveBeenCalled();
});

it("stays at the last step if the file from before is not the right one", async () => {
  const screen = await show({ ...me, state: "from_file", again: { ...again, keys: "saved" } });
  mockPick.mockResolvedValue({ name: "new.json", contents: "the new file" });
  await fireEvent.press(button(screen, "Choose the file from before"));
  await fireEvent.changeText(await screen.findByLabelText("Its password"), "password");
  mockController.sendKeyChange.mockRejectedValueOnce(new Error("Choose the backup file from before."));
  await fireEvent.press(button(screen, "Change keys for 8.192 XIAN"));
  await waitFor(() => expect(mockToast).toHaveBeenCalledWith("Choose the backup file from before.", "danger"));
  expect(screen.getByText("new.json")).toBeTruthy();
  expect(screen.queryByText("Your account has its new keys")).toBeNull();
});

it("doesn't speak of a recovery phrase to an account that came from a file", async () => {
  const screen = await show({ ...me, state: "from_file", again });
  expect(said(screen)).toContain("You need the backup file you have now, and you get a new one.");
  await fireEvent.press(button(screen, "Start"));
  expect(screen.getByText("Save your backup")).toBeTruthy();
  expect(said(screen)).not.toMatch(/recovery phrase|rotat|epoch|master|policy|legacy|hybrid|chi\b/i);
});

it("opens the file where the keys were changed", async () => {
  const screen = await show({ ...me, state: "replaced" });
  mockPick.mockResolvedValue({ name: "file.json", contents: "{}" });
  await fireEvent.changeText(screen.getByLabelText("Password of the file"), "password of the file");
  await fireEvent.press(button(screen, "Choose the backup file"));
  await waitFor(() => expect(mockController.openChangedKeys).toHaveBeenCalledWith("{}", "password of the file"));
});
