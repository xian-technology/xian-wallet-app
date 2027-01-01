import { XianClient, publicKeyFromPrivateKey } from "@xian-tech/client";

import { loadWalletState, updateWalletState } from "../storage";
import { createWalletController } from "../wallet-controller";

const mockDisk = new Map<string, string>();
let mockOnRead: () => void = () => undefined;
jest.mock("@react-native-async-storage/async-storage", () => ({
  __esModule: true,
  default: {
    getItem: async (key: string) => { mockOnRead(); return mockDisk.get(key) ?? null; },
    setItem: async (key: string, value: string) => { mockDisk.set(key, value); },
    removeItem: async (key: string) => { mockDisk.delete(key); }
  }
}));
jest.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => mockDisk.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => { mockDisk.set(key, value); },
  deleteItemAsync: async (key: string) => { mockDisk.delete(key); }
}));
jest.mock("@xian-tech/provider", () => ({}), { virtual: true });
// The phone's own crypto takes seconds in Node.
jest.mock("../wallet-kdf", () => ({ ...jest.requireActual<object>("../wallet-kdf"), WALLET_KDF_ITERATIONS: 1, assertWalletKdfIterations: () => undefined }));

const KEY = "11".repeat(32), ADDRESS = publicKeyFromPrivateKey(KEY);

let counter = 0;
/** Runs the step while a token is added at each of the first moments at which it looks at the stored wallet. */
async function amongOtherChanges(step: () => Promise<unknown>): Promise<string[]> {
  const added: string[] = [], changes: Promise<unknown>[] = [];
  mockOnRead = () => {
    if (added.length === 40) return;
    const contract = `con_${counter++}`;
    added.push(contract);
    changes.push(updateWalletState((wallet) => ({ ...wallet, watchedAssets: [...wallet.watchedAssets, { contract }] })));
  };
  await step();
  mockOnRead = () => undefined;
  await Promise.all(changes);
  expect(added.length).toBeGreaterThan(0);
  return added;
}
const tokens = async () => (await loadWalletState())!.watchedAssets.map(({ contract }) => contract);

afterEach(() => jest.restoreAllMocks());

it("keeps every other change while an account is renamed or gets new keys", async () => {
  const wallet = createWalletController(), { prototype } = XianClient;
  await wallet.createWallet({ password: "wallet-password", privateKey: KEY, chainId: "strict-test" });
  jest.spyOn(prototype, "getChainId").mockResolvedValue("strict-test");
  const chain = new Map<string, unknown>([
    ["_accounts.policy", { version: 2, transition_chi: 4096, enrollment_open: true }],
    [`_accounts.legacy.${ADDRESS}`, true],
    [`currency.balances.${ADDRESS}`, { __fixed__: "100" }],
    ["chi_cost.S.value", 500]
  ]);
  jest.spyOn(prototype, "getState").mockImplementation(async (...path) => chain.get(path.flat().filter(Boolean).join(".")) ?? null);
  await wallet.meetNetwork();

  expect(await tokens()).toEqual(["currency"]);
  const renamed = await amongOtherChanges(() => wallet.renameAccount(0, "Savings"));
  expect(await tokens()).toEqual(expect.arrayContaining(renamed));
  expect((await loadWalletState())!.accounts![0]!.name).toBe("Savings");

  const protectedOnes = await amongOtherChanges(() => wallet.saveUpgradeBackup("password of the file"));
  expect(await tokens()).toEqual(expect.arrayContaining(protectedOnes));
  expect(await wallet.getUpgrade()).toMatchObject({ state: "open", keys: "created" });
});
