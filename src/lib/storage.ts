import type {StoredPrivateProfile} from "@xian-tech/client/matrict-product";
import { withShownAddress, type StoredWalletAccount, type WalletAccounts } from "@xian-tech/client";
import { NewerWalletDataError } from "./newer-wallet";
import { OperationQueue } from "./operation-queue";
/**
 * Mobile storage adapter that implements the WalletControllerStore interface.
 * Uses expo-secure-store for sensitive data and AsyncStorage for general state.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import {
  xianDappPoliciesHaveSameScope,
  type XianDappPolicy
} from "@xian-tech/provider";

const WALLET_STATE_KEY = "xian_wallet_state";
const SESSION_KEY = "xian_unlocked_session";
const BIOMETRIC_SESSION_KEY = "xian_biometric_session_key";
const BIOMETRIC_ENABLED_KEY = "xian_biometric_enabled";
const CONTACTS_KEY = "xian_contacts";
const DEX_AVAILABILITY_KEY = "xian_dex_availability";
const REMEMBERED_NAMES_KEY = "xian_remembered_names";
const SENT_FOR_SITES_KEY = "xian_sent_for_sites";
// WalletConnect hands over only requests that did not expire yet, so the newest are enough.
const MAX_SENT_FOR_SITES = 50;

async function getSecureStoreItem(
  key: string,
  options?: SecureStore.SecureStoreOptions
): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(key, options);
  } catch {
    return null;
  }
}

async function deleteSecureStoreItem(
  key: string,
  options?: SecureStore.SecureStoreOptions
): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(key, options);
  } catch {
    // Missing or unavailable Keychain entries should not block logout/startup.
  }
}

export type AssetNetworkStatus = "available" | "not_found" | "unknown";

export interface AssetNetworkState {
  status?: AssetNetworkStatus;
  hidden?: boolean;
  lastCheckedAt?: string;
  error?: string;
}

export type AssetNetworkStates = Record<string, Record<string, AssetNetworkState>>;

// Stored wallet state written to AsyncStorage. Secret material is encrypted
// with the versioned walletEncryption parameters before persistence.
export interface StoredWalletEncryption {
  version: 1;
  algorithm: "PBKDF2-SHA256";
  iterations: number;
  salt: string;
}

export interface StoredWalletState {
  privateProfiles?:StoredPrivateProfile[];
  encryptedAccountVault?: string;
  /** The address in use on the active network, or "" while the account has none there. */
  publicKey: string;
  /** The secret of that address. The password is checked with the keys in `accounts`. */
  encryptedPrivateKey: string;
  encryptedMnemonic?: string;
  walletEncryption: StoredWalletEncryption;
  seedSource: "privateKey" | "mnemonic";
  mnemonicWordCount?: number;
  accounts?: StoredWalletAccount[];
  /** What the wallet learned about chains and their addresses, see `WalletAccounts`. */
  knownChains?: WalletAccounts["knownChains"];
  lastChains?: WalletAccounts["lastChains"];
  phraseIsNew?: boolean;
  activeAccountIndex?: number;
  rpcUrl: string;
  dashboardUrl?: string;
  activeNetworkId: string;
  networkPresets: Array<{
    id: string;
    name: string;
    chainId?: string;
    rpcUrl: string;
    dashboardUrl?: string;
    /** A token worth a dollar on this network: its pool with XIAN gives the price. */
    dollarToken?: string;
    allowInsecureHttp?: boolean;
    builtin?: boolean;
    /** Stated by whoever adds the network: only new accounts work there, whatever a node says. */
    strictAccounts?: boolean;
  }>;
  watchedAssets: Array<{
    contract: string;
    name?: string;
    symbol?: string;
    icon?: string;
    decimals?: number;
    hidden?: boolean;
    order?: number;
  }>;
  assetNetworkStates?: AssetNetworkStates;
  trustedDappPolicies?: XianDappPolicy[];
  connectedOrigins: string[];
  createdAt: string;
}

export interface StoredUnlockedSession {
  version: 2;
  sessionKey: string;
  expiresAt: number;
}

export interface StoredBiometricSessionKey {
  sessionKey: string;
  enabledAt: number;
}

export interface Contact {
  id: string;
  name: string;
  address: string;
}

export interface StoredDexAvailability {
  networkKey: string;
  contract: string;
  checkedAt: string;
}

/**
 * The format of the stored wallet; without a `version` it is 1. Raise and store it with
 * every change that this version would misread: an earlier app then leaves the data alone.
 */
const WALLET_STATE_VERSION = 1;

// Wallet state

/** The address in use always follows from what is known about the network, also in wallets of earlier versions. */
function inUse(state: StoredWalletState): StoredWalletState {
  const { publicKey, encryptedPrivateKey } = state;
  return withShownAddress(state.accounts?.length ? state
    : { ...state, accounts: [{ index: 0, name: "Account 1", publicKey, encryptedPrivateKey }] });
}

export async function loadWalletState(): Promise<StoredWalletState | null> {
  const raw = await AsyncStorage.getItem(WALLET_STATE_KEY);
  if (!raw) return null;
  let state: (StoredWalletState & { version?: unknown }) | null;
  try {
    state = JSON.parse(raw);
  } catch {
    return null;
  }
  const versions = [state?.version, state?.walletEncryption?.version].map((version) => Number(version ?? 1));
  if (!versions.every((version) => version <= WALLET_STATE_VERSION)) throw new NewerWalletDataError();
  return state && inUse(state);
}

const walletStateWrites = new OperationQueue();

/**
 * Changes part of the stored wallet. The change is applied to the latest state,
 * one writer at a time: a writer that saved a state it read earlier would undo
 * what the user did since, such as revoking a rule. Null without a wallet.
 */
export async function updateWalletState(
  update: (state: StoredWalletState) => StoredWalletState
): Promise<StoredWalletState | null> {
  return walletStateWrites.run(async () => {
    const current = await loadWalletState();
    if (!current) return null;
    const next = inUse(update(current));
    await AsyncStorage.setItem(WALLET_STATE_KEY, JSON.stringify(next));
    return next;
  });
}

/** Explicit wallet creation/import may replace the previous encryption context. */
export async function replaceWalletState(state: StoredWalletState): Promise<void> {
  const serialized = JSON.stringify(state);
  await walletStateWrites.run(async () => {
    await loadWalletState();
    await AsyncStorage.setItem(WALLET_STATE_KEY, serialized);
  });
}

export async function clearWalletState(): Promise<void> {
  await walletStateWrites.run(async () => {
    await loadWalletState();
    await AsyncStorage.removeItem(WALLET_STATE_KEY);
  });
}

function normalizeDexAvailability(value: unknown): StoredDexAvailability | null {
  if (typeof value !== "object" || value == null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.networkKey !== "string" ||
    typeof record.contract !== "string" ||
    typeof record.checkedAt !== "string"
  ) {
    return null;
  }
  return {
    networkKey: record.networkKey,
    contract: record.contract,
    checkedAt: record.checkedAt,
  };
}

export async function loadDexAvailability(
  networkKey: string
): Promise<StoredDexAvailability | null> {
  const raw = await AsyncStorage.getItem(DEX_AVAILABILITY_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    const entries = Array.isArray(parsed) ? parsed : Object.values(parsed);
    for (const entry of entries) {
      const normalized = normalizeDexAvailability(entry);
      if (normalized?.networkKey === networkKey) {
        return normalized;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export async function saveDexAvailability(
  availability: StoredDexAvailability
): Promise<void> {
  let entries: StoredDexAvailability[] = [];
  const raw = await AsyncStorage.getItem(DEX_AVAILABILITY_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      const rawEntries = Array.isArray(parsed) ? parsed : Object.values(parsed);
      entries = rawEntries
        .map(normalizeDexAvailability)
        .filter((entry): entry is StoredDexAvailability => entry != null);
    } catch {
      entries = [];
    }
  }

  const next = [
    availability,
    ...entries.filter((entry) => entry.networkKey !== availability.networkKey),
  ];
  await AsyncStorage.setItem(DEX_AVAILABILITY_KEY, JSON.stringify(next));
}

function unlockedSessionSecureStoreOptions(): SecureStore.SecureStoreOptions {
  return {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    keychainService: SESSION_KEY,
  };
}

function normalizeUnlockedSession(value: unknown): StoredUnlockedSession | null {
  if (
    typeof value !== "object" ||
    value == null ||
    Array.isArray(value)
  ) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (
    record.version !== 2 ||
    typeof record.sessionKey !== "string" ||
    record.sessionKey.length === 0 ||
    typeof record.expiresAt !== "number" ||
    !Number.isSafeInteger(record.expiresAt)
  ) {
    return null;
  }
  return {
    version: 2,
    sessionKey: record.sessionKey,
    expiresAt: record.expiresAt,
  };
}

// Unlocked session (stored in secure store). This record intentionally contains
// only device-wrapped session material; raw private keys and mnemonics are never
// persisted for an unlocked session.
export async function loadUnlockedSession(): Promise<StoredUnlockedSession | null> {
  const options = unlockedSessionSecureStoreOptions();
  const raw = await getSecureStoreItem(SESSION_KEY, options);
  if (!raw) return null;
  try {
    const session = normalizeUnlockedSession(JSON.parse(raw));
    if (!session) {
      await deleteSecureStoreItem(SESSION_KEY, options);
      return null;
    }
    if (session.expiresAt <= Date.now()) {
      await deleteSecureStoreItem(SESSION_KEY, options);
      return null;
    }
    return session;
  } catch {
    await deleteSecureStoreItem(SESSION_KEY, options);
    return null;
  }
}

export async function saveUnlockedSession(
  session: StoredUnlockedSession
): Promise<void> {
  const normalized = normalizeUnlockedSession(session);
  if (!normalized || normalized.expiresAt <= Date.now()) {
    throw new Error("refusing to persist an invalid unlocked session");
  }
  await SecureStore.setItemAsync(
    SESSION_KEY,
    JSON.stringify(normalized),
    unlockedSessionSecureStoreOptions()
  );
}

export async function clearUnlockedSession(): Promise<void> {
  await deleteSecureStoreItem(
    SESSION_KEY,
    unlockedSessionSecureStoreOptions()
  );
}

function biometricSecureStoreOptions(): SecureStore.SecureStoreOptions {
  return {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    requireAuthentication: true,
    authenticationPrompt: "Unlock Xian Wallet",
    keychainService: BIOMETRIC_SESSION_KEY,
  };
}

export async function isBiometricUnlockEnabled(): Promise<boolean> {
  return (await AsyncStorage.getItem(BIOMETRIC_ENABLED_KEY)) === "true";
}

export async function loadBiometricSessionKey(): Promise<StoredBiometricSessionKey | null> {
  const raw = await getSecureStoreItem(
    BIOMETRIC_SESSION_KEY,
    biometricSecureStoreOptions()
  );
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    await clearBiometricSessionKey();
    return null;
  }
}

export async function saveBiometricSessionKey(
  session: StoredBiometricSessionKey
): Promise<void> {
  await SecureStore.setItemAsync(
    BIOMETRIC_SESSION_KEY,
    JSON.stringify(session),
    biometricSecureStoreOptions()
  );
  await AsyncStorage.setItem(BIOMETRIC_ENABLED_KEY, "true");
}

export async function clearBiometricSessionKey(): Promise<void> {
  await deleteSecureStoreItem(
    BIOMETRIC_SESSION_KEY,
    biometricSecureStoreOptions()
  );
  await AsyncStorage.removeItem(BIOMETRIC_ENABLED_KEY);
}

async function loadNameBook(): Promise<Record<string, unknown>> {
  try {
    const book: unknown = JSON.parse((await AsyncStorage.getItem(REMEMBERED_NAMES_KEY)) ?? "{}");
    return book && typeof book === "object" ? { ...book } : {};
  } catch {
    return {};
  }
}

/** The names an account registered here: a node without an index cannot list them. */
export async function loadRememberedNames(accountKey: string): Promise<string[]> {
  const names = (await loadNameBook())[accountKey];
  return Array.isArray(names) ? names.filter((name) => typeof name === "string") : [];
}

export async function rememberName(accountKey: string, name: string): Promise<void> {
  const others = (await loadRememberedNames(accountKey)).filter((other) => other !== name);
  await AsyncStorage.setItem(REMEMBERED_NAMES_KEY, JSON.stringify({ ...(await loadNameBook()), [accountKey]: [...others, name] }));
}

type SentForSite = [request: string, txHash: string];

async function loadSentForSites(): Promise<SentForSite[]> {
  // A read failure must never authorize an automatic send or erase older entries.
  const raw = await AsyncStorage.getItem(SENT_FOR_SITES_KEY);
  try {
    const sent: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(sent) ? sent.filter(Array.isArray) as SentForSite[] : [];
  } catch {
    return [];
  }
}

/** The transaction that was signed for a site's request, also if the app was closed before the site had its answer. */
export async function loadSentForSite(request: string): Promise<string | undefined> {
  const matches = ([sentFor]: SentForSite) => sentFor === request;
  return manualWrites.find(matches)?.[1] ?? (await loadSentForSites()).find(matches)?.[1];
}

const sentForSiteWrites = new OperationQueue();

export type SiteApproval = "manual" | "automatic";
// Manual sends can proceed during a storage outage. Keep their hashes until a write succeeds.
let manualWrites: SentForSite[] = [];

export function saveSentForSite(request: string, txHash: string, approval: SiteApproval = "manual"): Promise<void> {
  return sentForSiteWrites.run(async () => {
    const pending: SentForSite[] = [[request, txHash], ...manualWrites];
    if (approval === "manual") manualWrites = pending.slice(0, MAX_SENT_FOR_SITES);
    const sent = [...pending, ...(await loadSentForSites())].slice(0, MAX_SENT_FOR_SITES);
    await AsyncStorage.setItem(SENT_FOR_SITES_KEY, JSON.stringify(sent));
    manualWrites = [];
  });
}

// Contacts
export async function loadContacts(): Promise<Contact[]> {
  const raw = await AsyncStorage.getItem(CONTACTS_KEY);
  if (!raw) return [];
  try {
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

export async function saveContacts(contacts: Contact[]): Promise<void> {
  await AsyncStorage.setItem(CONTACTS_KEY, JSON.stringify(contacts));
}

// Trusted dapp policies
function currentTrustedPolicies(state: StoredWalletState): XianDappPolicy[] {
  return Array.isArray(state.trustedDappPolicies)
    ? state.trustedDappPolicies
    : [];
}

export async function upsertTrustedDappPolicy(
  policy: XianDappPolicy
): Promise<void> {
  const updated = await updateWalletState((state) => ({
    ...state,
    trustedDappPolicies: [
      ...currentTrustedPolicies(state).filter(
        (existing) => !xianDappPoliciesHaveSameScope(existing, policy)
      ),
      policy
    ]
  }));
  if (!updated) {
    throw new Error("no wallet configured");
  }
}

export async function touchTrustedDappPolicy(policyId: string): Promise<void> {
  await updateWalletState((state) => ({
    ...state,
    trustedDappPolicies: currentTrustedPolicies(state).map((policy) =>
      policy.id === policyId
        ? {
            ...policy,
            lastUsedAt: Date.now(),
            useCount: (policy.useCount ?? 0) + 1
          }
        : policy
    )
  }));
}

export async function removeTrustedDappPolicy(policyId: string): Promise<void> {
  await updateWalletState((state) => ({
    ...state,
    trustedDappPolicies: currentTrustedPolicies(state).filter(
      (policy) => policy.id !== policyId
    )
  }));
}

// Build the store object matching WalletControllerStore interface
export function createMobileStore() {
  return {
    loadState: loadWalletState,
    replaceState: replaceWalletState,
    clearState: clearWalletState,
    loadUnlockedSession,
    saveUnlockedSession,
    clearUnlockedSession,
    isBiometricUnlockEnabled,
    loadBiometricSessionKey,
    saveBiometricSessionKey,
    clearBiometricSessionKey,
  };
}
