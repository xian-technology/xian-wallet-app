import React from "react";
import { BackHandler } from "react-native";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { describe, expect, it, jest, beforeEach } from "@jest/globals";
import * as Clipboard from "expo-clipboard";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system";

const mockUseWallet = jest.fn() as jest.Mock;

jest.mock("../../lib/wallet-context", () => ({
  useWallet: () => mockUseWallet()
}));

import { SetupScreen } from "../SetupScreen";

describe("SetupScreen", () => {
  const mockCreateWallet = jest.fn() as jest.Mock;
  const mockImportWalletBackup = jest.fn() as jest.Mock;
  const mockRefresh = jest.fn(async () => undefined) as jest.Mock;
  const mockUpdatePrefs = jest.fn(async () => undefined) as jest.Mock;
  const mockShowToast = jest.fn() as jest.Mock;
  const mnemonic = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu";

  beforeEach(() => {
    jest.clearAllMocks();
    (FileSystem as unknown as { __clearFileText: () => void }).__clearFileText();
    mockUseWallet.mockReturnValue({
      refresh: mockRefresh,
      updatePrefs: mockUpdatePrefs,
      showToast: mockShowToast,
      controller: {
        createWallet: mockCreateWallet,
        importWalletBackup: mockImportWalletBackup
      }
    });
  });

  const openImport = async (choice: string) => {
    const screen = await render(<SetupScreen />);
    await fireEvent.press(screen.getByText("I already have a wallet"));
    await fireEvent.press(screen.getByText(choice));
    return screen;
  };

  const createWallet = async () => {
    mockCreateWallet.mockImplementation(async () => ({ mnemonic }));
    const screen = await render(<SetupScreen />);
    await fireEvent.press(screen.getByText("Create wallet"));
    await fireEvent.changeText(screen.getByLabelText("Password"), "secret password");
    await fireEvent.changeText(screen.getByLabelText("Repeat it"), "secret password");
    await fireEvent.press(screen.getAllByText("Create wallet").at(-1)!);
    await screen.findByText("Save your recovery phrase");
    expect(screen.getByText("Step 2 of 2")).toBeTruthy();
    // Nobody has a backup file of an account yet: that is told where the keys are changed.
    expect(screen.queryByText(/backup file|only way/)).toBeNull();
    return screen;
  };

  it("covers a new recovery phrase until asked, and only then takes it for saved", async () => {
    const screen = await createWallet();
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(mockUpdatePrefs).toHaveBeenCalledWith({ phraseUnsaved: true, afterSetup: "created", accountFileWaits: false });
    expect(screen.queryByText("alpha")).toBeNull();
    await fireEvent.press(screen.getByText("I saved it"));
    expect(mockUpdatePrefs).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByText("Show the words"));
    for (const word of mnemonic.split(" ")) {
      expect(screen.getByText(word)).toBeTruthy();
    }
    await fireEvent.press(screen.getByText("Copy"));
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(mnemonic);
    expect(mockShowToast).toHaveBeenCalledWith("Copied. Other apps can read the clipboard.", "warning");

    await fireEvent.press(screen.getByText("I saved it"));
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(mockUpdatePrefs).toHaveBeenLastCalledWith({ phraseUnsaved: false });
  });

  it("opens the wallet and keeps the reminder when the phrase is left for later", async () => {
    const screen = await createWallet();
    await fireEvent.press(screen.getByText("Later"));
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(mockUpdatePrefs.mock.calls).toEqual([[{ phraseUnsaved: true, afterSetup: "created", accountFileWaits: false }]]);
  });

  it("stays at the phrase when Android's back button is pressed", async () => {
    const listening = new Set<Parameters<typeof BackHandler.addEventListener>[1]>();
    const listen = jest.spyOn(BackHandler, "addEventListener").mockImplementation((_, press) => {
      listening.add(press);
      return { remove: () => void listening.delete(press) };
    });
    const screen = await createWallet();
    // Unanswered, Android closes the app, and the words would be skipped.
    expect([...listening].map((press) => press({} as never))).toEqual([true]);
    expect(screen.getByText("Save your recovery phrase")).toBeTruthy();
    listen.mockRestore();
  });

  it("does not ask to save a phrase the user just typed in", async () => {
    mockCreateWallet.mockImplementation(async () => ({ mnemonic }));
    const screen = await openImport("Recovery phrase");
    await fireEvent.changeText(screen.getByLabelText("Recovery phrase"), ` ${mnemonic} `);
    await fireEvent.changeText(screen.getByLabelText("Password"), "secret password");
    await fireEvent.changeText(screen.getByLabelText("Repeat it"), "secret password");
    await fireEvent.press(screen.getByText("Import recovery phrase"));
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(mockCreateWallet).toHaveBeenCalledWith(expect.objectContaining({ mnemonic }));
    expect(mockUpdatePrefs.mock.calls).toEqual([[{ phraseUnsaved: false, afterSetup: "restored", accountFileWaits: false }]]);
    expect(screen.queryByText("Save your recovery phrase")).toBeNull();
  });

  it.each([
    ["", "", "Choose a password."],
    ["12345678901", "12345678901", "Use at least 12 characters for the password."],
    ["secret password", "secret passwort", "The passwords do not match."],
  ])("refuses the password %j repeated as %j", async (password, repeated, problem) => {
    const screen = await render(<SetupScreen />);
    await fireEvent.press(screen.getByText("Create wallet"));
    await fireEvent.changeText(screen.getByLabelText("Password"), password);
    await fireEvent.changeText(screen.getByLabelText("Repeat it"), repeated);
    await fireEvent.press(screen.getAllByText("Create wallet").at(-1)!);
    expect(await screen.findByText(problem)).toBeTruthy();
    expect(mockCreateWallet).not.toHaveBeenCalled();
  });

  it.each([
    ["Recovery phrase", "Import recovery phrase"],
    ["Private key", "Import private key"],
  ])("asks for 12 characters when importing a %s, too", async (secret, action) => {
    mockCreateWallet.mockImplementation(async () => ({}));
    const screen = await openImport(secret);
    await fireEvent.changeText(screen.getByLabelText(secret), "something");
    const type = async (password: string) => {
      await fireEvent.changeText(screen.getByLabelText("Password"), password);
      await fireEvent.changeText(screen.getByLabelText("Repeat it"), password);
      await fireEvent.press(screen.getByText(action));
    };
    await type("12345678901");
    expect(await screen.findByText("Use at least 12 characters for the password.")).toBeTruthy();
    expect(mockCreateWallet).not.toHaveBeenCalled();
    await type("123456789012");
    await waitFor(() => expect(mockCreateWallet).toHaveBeenCalledTimes(1));
  });

  it("restores a backup that has an older, shorter password", async () => {
    mockImportWalletBackup.mockImplementation(async () => undefined);
    const backup = {
      version: 2,
      kind: "xian-wallet-backup",
      encryption: { algorithm: "AES-256-GCM", kdf: "PBKDF2-SHA256", iterations: 600_000, salt: "salt", iv: "iv" },
      ciphertext: "ciphertext",
    };
    const screen = await openImport("Backup file");
    await fireEvent.changeText(screen.getByLabelText("Backup password"), "secret");
    await fireEvent.changeText(screen.getByLabelText("Or paste its contents"), JSON.stringify(backup));
    await fireEvent.press(screen.getByText("Import backup"));
    await waitFor(() => expect(mockImportWalletBackup).toHaveBeenCalledWith(backup, "secret"));
  });

  it.each(["Recovery phrase", "Private key"])("keeps the typed %s from the keyboard's suggestions and autofill", async (secret) => {
    const screen = await openImport(secret);
    expect(screen.getByLabelText(secret).props).toMatchObject({
      autoCapitalize: "none", autoComplete: "off", autoCorrect: false, spellCheck: false,
    });
  });

  it("makes a wallet first for the file of one account", async () => {
    jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({ canceled: false, assets: [{ uri: "file://account.json", name: "account.json", lastModified: 0 }] });
    (FileSystem as unknown as { __setFileText: (uri: string, text: string) => void })
      .__setFileText("file://account.json", JSON.stringify({ kind: "xian-account-master-encrypted" }, null, 2));
    mockCreateWallet.mockImplementation(async () => ({ mnemonic }));
    const screen = await openImport("Backup file");
    await fireEvent.press(screen.getByText("Choose backup file"));
    expect(await screen.findByText(/holds one account, not a whole wallet/)).toBeTruthy();
    expect(screen.getByText("Step 1 of 2")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Password"), "secret password");
    await fireEvent.changeText(screen.getByLabelText("Repeat it"), "secret password");
    await fireEvent.press(screen.getAllByText("Create wallet").at(-1)!);
    await screen.findByText("Save your recovery phrase");
    expect(mockUpdatePrefs).toHaveBeenCalledWith({ phraseUnsaved: true, afterSetup: "created", accountFileWaits: true });
  });

  it("forgets the file of one account when somebody goes back and starts anew", async () => {
    const screen = await openImport("Backup file");
    await fireEvent.changeText(screen.getByLabelText("Or paste its contents"), JSON.stringify({ kind: "xian-account-master-encrypted" }));
    await fireEvent.changeText(screen.getByLabelText("Backup password"), "password");
    await fireEvent.press(screen.getByText("Import backup"));
    await screen.findByText(/holds one account, not a whole wallet/);
    await fireEvent.press(screen.getByLabelText("Back"));
    await fireEvent.press(screen.getByText("Create wallet"));
    expect(screen.queryByText(/holds one account/)).toBeNull();
  });

  it("goes back step by step", async () => {
    const screen = await openImport("Private key");
    await fireEvent.press(screen.getByLabelText("Back"));
    expect(screen.getByText("Import wallet")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Back"));
    expect(screen.getByText("I already have a wallet")).toBeTruthy();
  });

  it("passes key imports through to the controller", async () => {
    mockCreateWallet.mockImplementation(async () => ({}));

    const screen = await openImport("Private key");
    await fireEvent.changeText(screen.getByLabelText("Private key"), "11".repeat(32));
    await fireEvent.changeText(screen.getByLabelText("Password"), "secret password");
    await fireEvent.changeText(screen.getByLabelText("Repeat it"), "secret password");
    await fireEvent.press(screen.getByText("Import private key"));

    await waitFor(() =>
      expect(mockCreateWallet).toHaveBeenCalledWith({
        password: "secret password",
        privateKey: "11".repeat(32),
      })
    );
  });

  it("imports a backup JSON file from setup", async () => {
    const backup = {
      version: 2,
      kind: "xian-wallet-backup",
      encryption: {
        algorithm: "AES-256-GCM",
        kdf: "PBKDF2-SHA256",
        iterations: 600_000,
        salt: "salt",
        iv: "iv",
      },
      ciphertext: "ciphertext",
    };
    (
      DocumentPicker.getDocumentAsync as unknown as {
        mockResolvedValueOnce: (value: unknown) => void;
      }
    ).mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: "file://backup.json", name: "backup.json" }],
    });
    (FileSystem as unknown as { __setFileText: (uri: string, text: string) => void })
      .__setFileText("file://backup.json", JSON.stringify(backup));
    mockImportWalletBackup.mockImplementation(async () => undefined);

    const screen = await openImport("Backup file");
    await fireEvent.changeText(screen.getByLabelText("Backup password"), "backup-pass");
    await fireEvent.press(screen.getByText("Choose backup file"));

    await waitFor(() => expect(screen.getByText("backup.json")).toBeTruthy());
    // Thousands of characters would push the password field off the page.
    expect(screen.getByLabelText("Or paste its contents").props.value).toBe("");
    await fireEvent.press(screen.getByText("Import backup"));

    await waitFor(() =>
      expect(mockImportWalletBackup).toHaveBeenCalledWith(backup, "backup-pass")
    );
    expect(mockRefresh).toHaveBeenCalled();
  });
});
