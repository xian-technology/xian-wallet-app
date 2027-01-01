/**
 * Every way to an account, from the first page of the app to a payment. Only the phone and the network are stand-ins.
 * The browser wallet (apps/wallet-extension/tests/account-setup.spec.ts) and the command line wallet
 * (tests/test_account_setup.py) walk the same ways to the same addresses.
 */
import { createHash } from "node:crypto";
import React from "react";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { generateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import * as Clipboard from "expo-clipboard";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system";
import { XianAccount, createAccountMaster, decodeSubmittedTransaction, exportAccountMaster, publicKeyFromPrivateKey, type XianSignedTransaction } from "@xian-tech/client";

const mockSecrets = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => mockSecrets.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void mockSecrets.set(key, value),
  deleteItemAsync: async (key: string) => void mockSecrets.delete(key)
}));
jest.mock("expo-font", () => ({ useFonts: () => [true, null] }));
jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("react-native-qrcode-svg", () => () => null);
jest.mock("@xian-tech/provider", () => ({}), { virtual: true });
jest.mock("../lib/walletconnect", () => ({ watchWalletConnectLinks: () => () => undefined, endOrphanedSessions: async () => undefined }));
// Its page is made by the app build.
jest.mock("../private/PrivateEngine", () => ({ PrivateEngine: () => null }));
jest.mock("../components/AppRequests", () => ({ AppRequests: () => null }));
jest.mock("../lib/crypto-polyfill");
const mockSaved: string[] = [];
jest.mock("../lib/private-files", () => ({ saveFile: async (_: string, contents: string) => mockSaved.push(contents) > 0 }));

import App from "../../App";

jest.setTimeout(60_000);

/** The first address of these words in every Xian wallet: xian-js/tests/vectors has the same. */
const PHRASE = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const FIRST = "e6bfc2f1d27cc4e016a23b4426244acc820eb670ba16f831d2d7a7c78addcb4d";
const SECOND = "417ce748ae0ce9d6e930c9bdda849ba4c2bcce7ff26ca569c8dd03c70d7d5f98";
const KEY = "11".repeat(32), KEY_ADDRESS = publicKeyFromPrivateKey(KEY);
const PASSWORD = "wallet password", FILE_PASSWORD = "password of the file";
const DEFAULT_NODE = "http://127.0.0.1:26657", OWN_NODE = "https://node.example";

type Screen = Awaited<ReturnType<typeof render>>;
let app: Screen;

/** A network as far as a wallet asks for it. */
const network = { url: DEFAULT_NODE, strict: true, listed: new Set<string>(), records: {} as Record<string, unknown>, holders: new Set<string>(), sent: [] as XianSignedTransaction[] };
const base64 = (value: unknown) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64");

function stateOf(path: string): [value: unknown, type?: string] {
  const [name = "", key = ""] = path.split(":");
  switch (name) {
    case "/get/_accounts.policy": return [network.strict ? { version: 2, transition_chi: 1000, enrollment_open: true } : null];
    case "/get/_accounts.legacy": return [network.listed.has(key) ? "True" : null];
    case "/get/_accounts.records": return [network.records[key] ?? null];
    case "/get/currency.balances": return network.holders.has(key) ? ["100", "decimal"] : [null];
    case "/get/chi_cost.S": return ["500"];
  }
  if (path.startsWith("/get_next_nonce/")) return ["0"];
  if (path.startsWith("/simulate_tx/")) return [{ status: 0, chi_used: 50, chi_rate: "500", tx_fee_mode: "paid_metered", estimated_fee: "0.1", max_tx_chi: 200_000 }];
  return [null];
}

async function answer(input: string | URL, init?: { body?: string }) {
  const url = new URL(input);
  if (!url.href.startsWith(network.url)) throw new TypeError("Network request failed");
  if (init?.body) {
    const { id, params } = JSON.parse(init.body);
    const wire = Buffer.from(params.tx, "base64"), tx = decodeSubmittedTransaction(wire, "xian_vm_v2") as XianSignedTransaction;
    if (tx.payload.contract === "_accounts") network.records[tx.payload.sender] = tx.payload.kwargs.record;
    network.sent.push(tx);
    return { id, jsonrpc: "2.0", result: { code: 0, log: "", hash: createHash("sha256").update(wire).digest("hex").toUpperCase() } };
  }
  switch (url.pathname) {
    case "/status": return { result: { node_info: { network: "xian-local-1" } } };
    case "/genesis": return { result: { genesis: { chain_id: "xian-local-1" } } };
    case "/tx": return { result: { hash: url.searchParams.get("hash")!.slice(2), height: "1", tx_result: { code: 0, log: "" } } };
  }
  const [value, info] = stateOf((url.searchParams.get("path") ?? "").replaceAll('"', ""));
  return { result: { response: { code: 0, info, value: value === null ? "AA==" : base64(value) } } };
}

beforeEach(async () => {
  Object.assign(network, { url: DEFAULT_NODE, strict: true, listed: new Set(), records: {}, holders: new Set(), sent: [] });
  globalThis.fetch = (async (input: string, init?: { body?: string }) => {
    const text = JSON.stringify(await answer(input, init));
    return new Response(text);
  }) as never;
  mockSecrets.clear();
  await AsyncStorage.clear();
  app = await render(<App />);
});

const shown = () => app.queryAllByText(/./).map(({ props }) => [props.children].flat().filter((part) => typeof part !== "object").join("")).join(" | ");
const see = (text: string | RegExp) =>
  waitFor(() => app.getAllByText(text), { timeout: 5_000, onTimeout: () => new Error(`no "${text}" on this page: ${shown()}`) });
/** The last one: a page has the same words as the button that leads to it, and the button comes last. */
const press = async (text: string) => { await see(text); await fireEvent.press(app.getAllByText(text).at(-1)!); };
const pressLabel = async (label: string) => fireEvent.press(await waitFor(() => app.getByLabelText(label)));
const type = async (label: string, text: string) => fireEvent.changeText(await waitFor(() => app.getByLabelText(label)), text);
const newPassword = async () => { await type("Password", PASSWORD); await type("Repeat it", PASSWORD); };

/** The app closed and opened again: nothing but the phone's storage is left. */
async function restart() {
  await cleanup();
  app = await render(<App />);
}

async function open(way: string) {
  await press("I already have a wallet");
  await press(way);
}

/** The next file that somebody picks on the phone. */
function onThePhone(contents: string) {
  (FileSystem as unknown as { __setFileText(uri: string, text: string): void }).__setFileText("file:///picked.json", contents);
  jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({ canceled: false, assets: [{ uri: "file:///picked.json", name: "picked.json", mimeType: "application/json", lastModified: 0 }] });
}

const short = (address: string) => `${address.slice(0, 8)}…${address.slice(-6)}`;

/** What every way has to end with: the account is there after a restart, its password opens it, and it pays. */
async function works(address: string, password = PASSWORD) {
  const before = network.sent.length;
  network.holders.add(address);
  await restart();
  await see(short(address));
  await press("Settings");
  await press("Lock wallet");
  await type("Password", password);
  await press("Unlock");
  await press("Send");
  await type("To", "ab".repeat(32));
  await type("Amount", "1");
  await press("Review");
  await press("Send transaction");
  await see("Transaction finalized.");
  expect(network.sent).toHaveLength(before + 1);
  expect(network.sent.at(-1)!.payload).toMatchObject({ sender: address, contract: "currency", function: "transfer" });
}

/** The file of an account whose keys no phrase brings back: a new one, or `address` after its keys were changed. */
async function accountFile(address?: string) {
  const master = createAccountMaster("xian-local-1", address, address ? 1 : 0, "77".repeat(32), 2, 3);
  network.records[master.sender] = master.record;
  return { address: master.sender, contents: await exportAccountMaster(master, FILE_PASSWORD) };
}

/** From the first page to a wallet with the account of the twelve words. */
async function restorePhrase(words = PHRASE) {
  await open("Recovery phrase");
  await type("Recovery phrase", words);
  await newPassword();
  await press("Import recovery phrase");
}

const wordsOnPage = () => app.getAllByText(/^[a-z]{3,8}$/).map(({ props }) => props.children).join(" ");
async function readWords(): Promise<string> {
  await press("Show the words");
  return wordsOnPage();
}

describe("a new wallet", () => {
  it("has the account of the words it shows", async () => {
    await press("Create wallet");
    await newPassword();
    await press("Create wallet");
    const words = await readWords();
    await press("I saved it");
    await works(XianAccount.fromPhrase(words, 0).address);
    expect(app.queryByText("Save your recovery phrase")).toBeNull();
  });

  it("reminds of the words that were left for later, also after a restart, until they are saved", async () => {
    await press("Create wallet");
    await newPassword();
    await press("Create wallet");
    await press("Later");
    await restart();
    await press("Save your recovery phrase");
    await type("Password", PASSWORD);
    await press("Show recovery phrase");
    const words = wordsOnPage();
    await press("I saved it");
    await waitFor(() => expect(app.queryByText("Save your recovery phrase")).toBeNull());
    await works(XianAccount.fromPhrase(words, 0).address);
  });
});

describe("a wallet that was somewhere else", () => {
  it.each([
    ["12 words", PHRASE],
    ["12 words with capitals, spaces and lines", `  ${PHRASE.toUpperCase().replaceAll(" ", " \n ")} `]
  ])("comes back from %s", async (_, words) => {
    await restorePhrase(words);
    await works(FIRST);
  });

  it("comes back from 24 words", async () => {
    const words = generateMnemonic(wordlist, 256);
    await restorePhrase(words);
    await works(XianAccount.fromPhrase(words, 0).address);
  });

  const importKey = async (key = KEY) => {
    await open("Private key");
    await type("Private key", key);
    await newPassword();
    await press("Import private key");
  };

  it("comes back from a private key on a network that takes one", async () => {
    network.strict = false;
    await importKey();
    await works(KEY_ADDRESS);
  });

  it("is led from an old private key to new keys", async () => {
    network.listed.add(KEY_ADDRESS);
    network.holders.add(KEY_ADDRESS);
    await importKey(`0x${KEY}`);
    await see(/^This account comes from the old network/);
    await press("Protect your account");
    await type("Password for the file", FILE_PASSWORD);
    await type("Repeat it", FILE_PASSWORD);
    await press("Save backup file");
    await waitFor(() => expect(mockSaved).toHaveLength(1));
    await type("Password of the file", FILE_PASSWORD);
    onThePhone(mockSaved[0]!);
    await press("Choose the saved file");
    await press("Protect account for 2 XIAN");
    await see("Your account is protected");
    await works(KEY_ADDRESS);
  });

  it("is led from a private key that is of no use here to an account that is", async () => {
    await importKey();
    await see("No address on this network");
    await press("Go to your accounts");
    await press("Add account");
    await type("Password", PASSWORD);
    await press("Show recovery phrase");
    const words = wordsOnPage();
    await restart();
    await works(XianAccount.fromPhrase(words, 0).address);
  });

  it("comes back with all its accounts from its backup file", async () => {
    await restorePhrase();
    await see(short(FIRST));
    await press("Settings");
    await press("Accounts");
    await press("Add account");
    await see(short(SECOND));
    await restart();
    await press("Settings");
    await press("Encrypted backup");
    await type("Backup password", FILE_PASSWORD);
    await fireEvent.changeText(app.getAllByLabelText("Repeat it")[0]!, FILE_PASSWORD);
    await press("Export backup");
    await press("Copy");
    const file = jest.mocked(Clipboard.setStringAsync).mock.calls.at(-1)![0];
    await restart();
    await press("Settings");
    await press("Remove wallet");
    // On Android the screen title comes after the confirmation button.
    await see("Cancel");
    await fireEvent.press(app.getByRole("button", { name: "Remove wallet" }));

    await open("Backup file");
    onThePhone(file);
    await press("Choose backup file");
    await see("picked.json");
    await press("Import backup");
    await see("Enter the backup password.");
    await type("Backup password", "not the password");
    await press("Import backup");
    await see("That password is not right.");
    await type("Backup password", FILE_PASSWORD);
    await press("Import backup");
    // The password of the file is the one of this wallet from now on.
    await works(SECOND, FILE_PASSWORD);
    await restart();
    await press("Settings");
    await press("Accounts");
    await see(short(FIRST));
  });
});

describe("the file of one account", () => {
  const openFile = async (contents: string) => {
    onThePhone(contents);
    await press("Choose backup file");
    await type("Its password", FILE_PASSWORD);
    await press("Open the account");
  };

  it("leads to a wallet of its own first", async () => {
    const { address, contents } = await accountFile();
    await open("Backup file");
    onThePhone(contents);
    await press("Choose backup file");
    await see(/Your file holds one account/);
    await newPassword();
    await press("Create wallet");
    await press("Later");
    // The app may be closed before the file is opened: the wallet still asks for it.
    await restart();
    await press("Open your account file");
    await openFile(contents);
    await press("Done");
    expect(app.queryByText("Open your account file")).toBeNull();
    await works(address);
  });

  it("joins the other accounts of a wallet", async () => {
    const { address, contents } = await accountFile();
    await restorePhrase();
    await see(short(FIRST));
    await press("Settings");
    await press("Accounts");
    await press("Open an account from a file");
    await openFile(contents);
    await press("Done");
    await works(address);
  });

  it("opens the account of a phrase whose keys were changed", async () => {
    const { contents } = await accountFile(FIRST);
    await restorePhrase();
    await see("The keys of this account were changed");
    await press("Open the backup file");
    await type("Password of the file", "not the password");
    onThePhone(contents);
    await press("Choose the backup file");
    await see("That password is not right.");
    await type("Password of the file", FILE_PASSWORD);
    onThePhone(contents);
    await press("Choose the backup file");
    await see("The file has the keys of this account. You can use it here again.");
    await works(FIRST);
  });
});

describe("what is wrong is said, and can be put right", () => {
  it.each([
    ["Recovery phrase", "Import recovery phrase", "Enter your recovery phrase.", PHRASE.replace("yellow", "legal"), "This is not a recovery phrase. Check every word and their order."],
    ["Private key", "Import private key", "Enter your private key.", KEY.slice(1), "A private key has 64 characters: 0-9 and a-f."]
  ])("%s", async (way, button, missing, wrong, reason) => {
    await open(way);
    await press(button);
    await see(missing);
    await type(way, way === "Private key" ? KEY : PHRASE);
    await press(button);
    await see("Choose a password.");
    await type("Password", "too short");
    await press(button);
    await see("Use at least 12 characters for the password.");
    await type("Password", PASSWORD);
    await press(button);
    await see("The passwords do not match.");
    await type("Repeat it", PASSWORD);
    await type(way, wrong);
    await press(button);
    await see(reason);
    // Nothing was made of it.
    await restart();
    await see("I already have a wallet");
  });

  it("Backup file", async () => {
    await open("Backup file");
    await press("Import backup");
    await see("Enter your backup file.");
    onThePhone("{}");
    await press("Choose backup file");
    await see("invalid wallet backup");
  });
});

describe("the network", () => {
  const create = async () => {
    await press("Create wallet");
    await newPassword();
    await press("Create wallet");
    const words = await readWords();
    await press("I saved it");
    return XianAccount.fromPhrase(words, 0).address;
  };

  it("is asked for while none answers, and a wrong address can be put right", async () => {
    network.url = OWN_NODE;
    const address = await create();
    await see("Connect to a network");
    await type("Chain ID", "xian-local-1");
    await type("Node address", "http://node.example");
    await press("Connect");
    await see(/This address starts with http:/);
    await type("Node address", "https://nobody.example");
    await press("Connect");
    await see("No answer from this address. Check it and try again.");
    // The step waits, with what was typed, if the app is closed.
    await restart();
    await waitFor(() => expect(app.getByLabelText("Node address").props.value).toBe("https://nobody.example"));
    await type("Node address", OWN_NODE);
    await press("Connect");
    await works(address);
  });

  it("can wait: the address is there without it, and pays as soon as the network is back", async () => {
    network.url = OWN_NODE;
    const address = await create();
    await press("Later");
    await see(short(address));
    await restart();
    await see("The network cannot be reached");
    expect(app.queryByText("Connect to a network")).toBeNull();
    network.url = DEFAULT_NODE;
    await works(address);
  });

  it("is missed when it goes away", async () => {
    await see(short(await create()));
    network.url = OWN_NODE;
    await pressLabel("Local node, online. Refresh");
    await see("The network cannot be reached");
  });
});
