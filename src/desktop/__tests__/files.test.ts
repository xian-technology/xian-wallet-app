import { getStringAsync, setStringAsync } from "../clipboard";
import { pickWalletBackup } from "../../lib/pick-wallet-backup.web";
import { pickPrivateFile, saveFile, sharePrivateFile } from "../../lib/private-files.web";

const mockInvoke = jest.fn();
jest.mock("@tauri-apps/api/core", () => ({
  invoke: (command: string, args: unknown) => mockInvoke(command, args)
}), { virtual: true });

beforeEach(() => mockInvoke.mockReset());
const active = () => true;
const stale = () => false;

it("opens both account files and wallet backups without exposing a file path", async () => {
  const account = { name: "key.json", contents: '{"kind":"xian-account-master-encrypted"}' };
  mockInvoke.mockResolvedValueOnce(account).mockResolvedValueOnce(null);
  expect(await pickWalletBackup()).toEqual(account);
  expect(mockInvoke).toHaveBeenCalledWith("pick_wallet_file", { kind: "backup" });
  expect(await pickWalletBackup()).toBeNull();
});

it("uses the invoice limit in bytes even when a smaller limit is requested", async () => {
  mockInvoke.mockResolvedValue({ contents: "éé" });
  expect(await pickPrivateFile("*/*", active, 4)).toBe("éé");
  expect(mockInvoke).toHaveBeenCalledWith("pick_wallet_file", { kind: "invoice" });
  await expect(pickPrivateFile("*/*", active, 3)).rejects.toThrow("32 KiB");
  mockInvoke.mockResolvedValueOnce({ contents: "" });
  await expect(pickPrivateFile("*/*", active, 32_768)).rejects.toThrow("32 KiB");
});

it("reads private backup files without an invoice limit", async () => {
  const contents = "a".repeat(32_769);
  mockInvoke.mockResolvedValueOnce({ contents }).mockResolvedValueOnce(null);
  expect(await pickPrivateFile("application/json", active)).toBe(contents);
  expect(mockInvoke).toHaveBeenCalledWith("pick_wallet_file", { kind: "backup" });
  expect(await pickPrivateFile("application/json", active)).toBeNull();
});

it("ignores an opened file if the original screen has closed", async () => {
  mockInvoke.mockResolvedValue({ contents: "xmi1:invoice" });
  expect(await pickPrivateFile("*/*", stale, 32_768)).toBeNull();
  expect(mockInvoke).not.toHaveBeenCalled();
  const current = jest.fn().mockReturnValueOnce(true).mockReturnValue(false);
  expect(await pickPrivateFile("*/*", current, 32_768)).toBeNull();
});

it.each(["xian-private-wallet.json", "xian-wallet-backup-2026-12-30.json", "xian-wallet-new-keys-2026-12-30.json"])(
  "saves %s only to the destination chosen in the native dialog", async (name) => {
    mockInvoke.mockResolvedValueOnce(7).mockResolvedValueOnce(undefined);
    expect(await saveFile(name, "ciphertext")).toBe(true);
    expect(mockInvoke.mock.calls).toEqual([
      ["choose_wallet_export", { name }],
      ["save_wallet_file", { ticket: 7, contents: "ciphertext" }]
    ]);
  }
);

it("uses the same save dialog for a private invoice", async () => {
  const name = "xian-private-invoice.xmi";
  mockInvoke.mockResolvedValueOnce(42).mockResolvedValueOnce(undefined);
  await sharePrivateFile(name, "xmi1:invoice", "application/octet-stream", active);
  expect(mockInvoke.mock.calls).toEqual([
    ["choose_wallet_export", { name }],
    ["save_wallet_file", { ticket: 42, contents: "xmi1:invoice" }]
  ]);
});

it("sends no data after cancellation or if the screen changes", async () => {
  expect(await saveFile("a.json", "value", stale)).toBe(false);
  expect(mockInvoke).not.toHaveBeenCalled();
  mockInvoke.mockResolvedValueOnce(null).mockResolvedValueOnce(9);
  expect(await saveFile("a.json", "value")).toBe(false);
  expect(mockInvoke).toHaveBeenCalledTimes(1);
  const current = jest.fn().mockReturnValueOnce(true).mockReturnValue(false);
  expect(await saveFile("a.json", "value", current)).toBe(false);
  expect(mockInvoke).toHaveBeenLastCalledWith("save_wallet_file", { ticket: 9, contents: null });
});

it("turns native errors into messages the wallet can display", async () => {
  mockInvoke.mockRejectedValueOnce("Unable to open file.");
  await expect(pickWalletBackup()).rejects.toThrow("Unable to open file.");
  mockInvoke.mockResolvedValueOnce(2).mockRejectedValueOnce("Unable to save file.");
  await expect(saveFile("a.json", "value")).rejects.toThrow("Unable to save file.");
});

it("only accesses native clipboard text on request", async () => {
  expect(mockInvoke).not.toHaveBeenCalled();
  mockInvoke.mockResolvedValueOnce(undefined).mockResolvedValueOnce("wc:test");
  expect(await setStringAsync("an address")).toBe(true);
  expect(await getStringAsync()).toBe("wc:test");
  expect(mockInvoke.mock.calls).toEqual([
    ["copy_wallet_text", { text: "an address" }],
    ["paste_wallet_text", undefined]
  ]);
});

it("does not claim that a failed clipboard action succeeded", async () => {
  mockInvoke.mockRejectedValue("Clipboard unavailable.");
  await expect(setStringAsync("an address")).rejects.toThrow("Clipboard unavailable.");
  await expect(getStringAsync()).rejects.toThrow("Clipboard unavailable.");
});
