import {parsePrivateProfiles} from "@xian-tech/client/matrict-product";
import { ACCOUNT_TEXT, AccountUpgradeVault, MasterAccountTransitionDraft, UpgradeError, XianAccount, XianClient, accountWith, askNetwork, canonicalAccountJson, exportAccountMaster, decodeRuntime, freePlace, missingNewAccounts, newAccountOf, nextAccount, oldPhraseKeys, oldPrivateKey, parseAccountVault, parseKnownChains, privateKeyAccount, uncheckedAddressText, upgradeNotice, withNetworkFacts, withNewAccounts, withShownAddress, withUsableAddress, type AccountBackup, type AccountKeyRole, type AccountOperation, type AccountUpgradeStatus, type KeyChangeStatus, type StoredWalletAccount, type XianSigner, type XianUnsignedTransaction } from "@xian-tech/client";
/**
 * Mobile wallet controller — portable business logic.
 * This keeps wallet storage semantics aligned with wallet-core while using
 * the React Native crypto polyfill for encryption and derivation.
 */
import { generateMnemonic, mnemonicToSeed, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import {
  Ed25519Signer,
} from "@xian-tech/client";

import {
  type StoredWalletState,
  type StoredWalletEncryption,
  type StoredUnlockedSession,
  createMobileStore,
  updateWalletState
} from "./storage";
import {
  sha256Digest,
  letScreenPaint,
  pbkdf2DeriveKey,
  aesGcmEncrypt,
  aesGcmDecrypt
} from "./crypto-polyfill";
import {
  base64ToBytes,
  bytesToBase64,
  decryptWalletBackup,
  encryptWalletBackupPayload,
  type WalletBackup,
  type WalletBackupPayload
} from "./wallet-backup";
import { assertRpcTransportAllowed, requireConfiguredChain, rpcOptionsForState } from "./network-security";
import { newPasswordProblem } from "./new-password";
import { OperationQueue } from "./operation-queue";
import { loadPreferences } from "./preferences";
import { sessionExpiry } from "./session-expiry";
import { WALLET_KDF_ITERATIONS, assertWalletKdfIterations } from "./wallet-kdf";

const ENCODER = new TextEncoder();
export const WALLET_STATE_KDF_ITERATIONS = WALLET_KDF_ITERATIONS;

const INVALID_PRIVATE_KEY = "A private key has 64 characters: 0-9 and a-f.";
const INVALID_PHRASE = "This is not a recovery phrase. Check every word and their order.";
const WALLET_STATE_KDF_ALGORITHM = "PBKDF2-SHA256";
const WALLET_STATE_KDF_VERSION = 1;
const WALLET_STATE_KDF_SALT_BYTES = 16;

const store = createMobileStore();

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeMnemonic(mnemonic: string): string | null {
  const normalized = mnemonic.trim().replace(/\s+/g, " ").toLowerCase();
  return validateMnemonic(normalized, wordlist) ? normalized : null;
}

function normalizePrivateKeyInput(value?: string): string | undefined {
  if (!value) {
    return undefined;
  }
  const key = oldPrivateKey(value);
  if (!key) {
    throw new Error(INVALID_PRIVATE_KEY);
  }
  return key;
}

function encryptWithKey(plaintext: string, key: Uint8Array): string {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = aesGcmEncrypt(key, iv, ENCODER.encode(plaintext));
  return JSON.stringify({
    algorithm: "AES-GCM",
    keySource: "wallet-session-key",
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(ciphertext)
  });
}

function decryptWithKey(payload: string, key: Uint8Array): string {
  const parsed = JSON.parse(payload) as {
    keySource?: string;
    iv: string;
    ciphertext: string;
  };
  if (parsed.keySource !== "wallet-session-key") {
    throw new Error("payload is not encrypted with a wallet session key");
  }
  const plaintext = aesGcmDecrypt(
    key,
    base64ToBytes(parsed.iv),
    base64ToBytes(parsed.ciphertext)
  );
  return new TextDecoder().decode(plaintext);
}

function createWalletEncryptionParams(): StoredWalletEncryption {
  const salt = bytesToBase64(
    crypto.getRandomValues(new Uint8Array(WALLET_STATE_KDF_SALT_BYTES))
  );
  return {
    version: WALLET_STATE_KDF_VERSION,
    algorithm: WALLET_STATE_KDF_ALGORITHM,
    iterations: WALLET_STATE_KDF_ITERATIONS,
    salt,
  };
}

async function createWalletSessionKey(password: string): Promise<{
  walletEncryption: StoredWalletEncryption;
  sessionKey: string;
}> {
  const walletEncryption = createWalletEncryptionParams();
  return {
    walletEncryption,
    sessionKey: await deriveWalletSessionKey(password, walletEncryption)
  };
}

function decodeWalletEncryptionSalt(walletEncryption: unknown): Uint8Array {
  if (!isRecord(walletEncryption)) {
    throw new Error("invalid wallet encryption parameters");
  }

  const { version, algorithm, iterations, salt: saltValue } = walletEncryption;
  assertWalletKdfIterations(iterations);
  if (
    version !== WALLET_STATE_KDF_VERSION ||
    algorithm !== WALLET_STATE_KDF_ALGORITHM ||
    typeof saltValue !== "string"
  ) {
    throw new Error("invalid wallet encryption parameters");
  }

  let salt: Uint8Array;
  try {
    salt = base64ToBytes(saltValue);
  } catch {
    throw new Error("invalid wallet encryption parameters");
  }
  if (salt.length !== WALLET_STATE_KDF_SALT_BYTES) {
    throw new Error("invalid wallet encryption parameters");
  }
  return salt;
}

async function deriveWalletSessionKey(
  password: string,
  walletEncryption: StoredWalletEncryption
): Promise<string> {
  const key = await pbkdf2DeriveKey(
    ENCODER.encode(password),
    decodeWalletEncryptionSalt(walletEncryption),
    walletEncryption.iterations
  );
  return bytesToBase64(key);
}

function sessionKeyBytes(sessionKey: string): Uint8Array {
  const bytes = base64ToBytes(sessionKey);
  if (bytes.length !== 32) {
    throw new Error("wallet session key must be 32 bytes");
  }
  return bytes;
}

async function derivePrivateKeyFromMnemonic(
  mnemonic: string,
  accountIndex: number = 0
): Promise<string> {
  if (!Number.isInteger(accountIndex) || accountIndex < 0 || accountIndex > 0xffffffff) {
    throw new Error("account index must be an integer between 0 and 4294967295");
  }
  const normalized = normalizeMnemonic(mnemonic);
  if (!normalized) {
    throw new Error(INVALID_PHRASE);
  }

  await letScreenPaint();
  return oldPhraseKeys(await mnemonicToSeed(normalized), accountIndex)[0]!;
}

function getPublicKey(privateKeyHex: string): string {
  return new Ed25519Signer(privateKeyHex).address;
}

async function encryptPrivateKeyWithSessionKey(
  privateKey: string,
  sessionKey: string
): Promise<string> {
  const normalized = normalizePrivateKeyInput(privateKey);
  if (!normalized) {
    throw new Error(INVALID_PRIVATE_KEY);
  }
  return encryptWithKey(normalized, sessionKeyBytes(sessionKey));
}

async function decryptPrivateKeyWithSessionKey(
  payload: string,
  sessionKey: string
): Promise<string> {
  const normalized = normalizePrivateKeyInput(
    decryptWithKey(payload, sessionKeyBytes(sessionKey))
  );
  if (!normalized) {
    throw new Error("missing private key after decryption");
  }
  return normalized;
}

async function encryptMnemonicWithSessionKey(
  mnemonic: string,
  sessionKey: string
): Promise<string> {
  const normalized = normalizeMnemonic(mnemonic);
  if (!normalized) {
    throw new Error(INVALID_PHRASE);
  }
  return encryptWithKey(normalized, sessionKeyBytes(sessionKey));
}

async function decryptMnemonicWithSessionKey(
  payload: string,
  sessionKey: string
): Promise<string> {
  const normalized = normalizeMnemonic(
    decryptWithKey(payload, sessionKeyBytes(sessionKey))
  );
  if (!normalized) {
    throw new Error("missing mnemonic after decryption");
  }
  return normalized;
}

/** Signs for the account in use. New accounts sign no messages for sites. */
type WalletSigner = XianSigner & { signMessage(message: string): string };

export interface UnlockedWalletMaterial {
  state: StoredWalletState;
  /** The secret of the address in use, or "" while the account has none on this network. */
  privateKey: string;
  /** Null without an address. */
  signer: WalletSigner | null;
  mnemonic?: string;
  sessionKey: string;
  expiresAt: number;
}

function storedVault({ encryptedAccountVault }: Pick<StoredWalletState, "encryptedAccountVault">, sessionKey: string) {
  return encryptedAccountVault
    ? parseAccountVault(decodeRuntime(decryptWithKey(encryptedAccountVault, sessionKeyBytes(sessionKey)), "xian_vm_v1"))
    : null;
}

type Identity = Pick<StoredWalletState, "publicKey" | "accounts" | "encryptedAccountVault">;
/** The signer that belongs to a stored address. Refuses a secret of another one. */
function identitySigner(state: Identity, privateKey: string, sessionKey: string): WalletSigner | null {
  if (!state.publicKey) return null;
  if (accountWith(state.accounts ?? [], state.publicKey)?.newAccount?.address === state.publicKey) {
    const account = new XianAccount(privateKey);
    if (account.address === state.publicKey) return account;
  }
  const signer = new Ed25519Signer(privateKey);
  if (signer.address === state.publicKey) return signer;
  const vault = storedVault(state, sessionKey);
  if (!vault || ![...vault.active, ...(vault.retained ?? []), ...vault.pending.map(p => p.candidate)].some(b => b.sender === state.publicKey && b.secret.ed25519_seed === privateKey)) throw new Error("private key does not match stored account");
  return signer;
}

/** The address in use once the network has confirmed it, or why it can't be used. */
function requireAddress(state: StoredWalletState): string {
  const missing = uncheckedAddressText(state);
  if (missing) throw new Error(missing);
  return state.publicKey;
}

function accountContext(state: StoredWalletState): string {
  return JSON.stringify([state.walletEncryption, state.publicKey, state.activeNetworkId, state.rpcUrl, rpcOptionsForState(state).expectedChainId]);
}
export function mobileAccountVault(material: UnlockedWalletMaterial, client: XianClient): AccountUpgradeVault {
  const generation = sessionGeneration;
  const assertSameContext = (state: StoredWalletState | null, session: StoredUnlockedSession | null) => {
    if (generation !== sessionGeneration || !state || !session || session.expiresAt <= Date.now() ||
        session.sessionKey !== material.sessionKey ||
        accountContext(state) !== accountContext(material.state))
      throw new Error("wallet locked or changed during account operation");
    return state;
  };
  const assertContext = async () => assertSameContext(...await Promise.all([store.loadState(), store.loadUnlockedSession()]));
  return new AccountUpgradeVault({
    load: async () => {
      return storedVault(await assertContext(), material.sessionKey);
    },
    save: async vault => {
      const encryptedAccountVault = encryptWithKey(canonicalAccountJson(vault), sessionKeyBytes(material.sessionKey));
      const session = await store.loadUnlockedSession();
      const saved = await updateWalletState((state) => ({ ...assertSameContext(state, session), encryptedAccountVault }));
      if (!saved) throw new Error("wallet locked or changed during account operation");
    }
  }, {
    getChainId: () => client.getChainId(),
    getNonce: sender => client.getNonce(sender),
    getState: (contract, variable, keys) => client.getState(contract, variable, keys),
    getTx: hash => client.getTx(hash),
    broadcastTx: async tx => { await assertContext(); return client.broadcastTx(tx); }
  }, material.signer instanceof XianAccount ? material.signer : undefined);
}

const accountOperations = new OperationQueue();

export async function signWalletTransaction(client: XianClient, privateKey: string, tx: XianUnsignedTransaction) {
  return accountOperations.run(async () => {
    const material = await loadUnlockedWalletMaterial();
    if (!material?.signer || material.privateKey !== privateKey || material.state.publicKey !== tx.payload.sender) throw new Error("wallet locked or selected account changed");
    requireAddress(material.state);
    const vault = mobileAccountVault(material, client);
    try {
      return await vault.sign(tx, material.signer);
    } catch (error) {
      const reason = await notReadyReason(vault, material.state);
      throw reason ? new Error(reason) : error;
    }
  });
}

/** Why the account in use can't sign now. A read that fails decides nothing: signing checks by itself. */
async function notReadyReason(vault: AccountUpgradeVault, state: StoredWalletState): Promise<string | null> {
  if (oddNetwork === networkContext(state)) return ACCOUNT_TEXT.contradiction;
  return vault.upgradeStatus(state.publicKey).then((status) => upgradeNotice(status)?.text ?? null, () => null);
}

/** The same before anything is asked of the person. */
export async function reasonNotReady(): Promise<string | null> {
  const material = await loadUnlockedWalletMaterial();
  if (!material) return null;
  const { state } = material;
  return uncheckedAddressText(state) ?? accountOperations.run(async () => notReadyReason(
    mobileAccountVault(material, new XianClient({ rpcUrl: state.rpcUrl })), state));
}

const networkContext = (state: StoredWalletState): string =>
  JSON.stringify([state.walletEncryption, state.activeNetworkId, state.rpcUrl, rpcOptionsForState(state).expectedChainId]);
/** The network whose node said something else about accounts than was learned before. */
let oddNetwork: string | null = null;

/** The network of an unlocked wallet, and what decides about its use. */
async function openNetwork() {
  const material = await loadUnlockedWalletMaterial();
  if (!material) throw new Error("wallet is locked");
  const { expectedChainId, allowInsecureHttp } = rpcOptionsForState(material.state);
  assertRpcTransportAllowed(material.state.rpcUrl, allowInsecureHttp);
  // A new client each time: it remembers the chain ID of its first answer.
  const client = new XianClient({ rpcUrl: material.state.rpcUrl });
  return { material, client, chainId: async () => requireConfiguredChain(await client.getChainId(), expectedChainId) };
}

/** The accounts of the phrase, for `askNetwork` and its like. The screen paints first: the work blocks it. */
const phraseWork = ({ mnemonic, sessionKey }: UnlockedWalletMaterial) => ({
  phraseSeed: async () => {
    if (!mnemonic) return null;
    await letScreenPaint();
    return mnemonicToSeed(mnemonic);
  },
  encrypt: async (secret: string) => encryptPrivateKeyWithSessionKey(secret, sessionKey)
});

/** Gives the accounts of an earlier version their new addresses, without a network. Whether it changed any. */
async function addNewAccounts(): Promise<boolean> {
  return accountOperations.run(async () => {
    const material = await loadUnlockedWalletMaterial(), generation = sessionGeneration;
    if (!material) return false;
    const missing = await missingNewAccounts({ wallet: material.state, ...phraseWork(material) });
    if (Object.keys(missing).length === 0) return false;
    await updateWalletState((current) => {
      if (generation !== sessionGeneration) throw new Error("wallet changed while looking for its accounts");
      return withNewAccounts(current, missing);
    });
    return true;
  });
}

/**
 * Asks the network which addresses are of use there, and puts the one of the account in use in
 * place. Without an answer it throws, and everything stays as it was learned before.
 */
export async function meetNetwork(): Promise<{ changed: boolean; contradiction: boolean }> {
  return accountOperations.run(async () => {
    const { material, client, chainId } = await openNetwork();
    const { state, sessionKey } = material;
    const generation = sessionGeneration, network = networkContext(state), before = JSON.stringify(state);
    const facts = await askNetwork({
      client, chainId: await chainId(), wallet: state,
      ...phraseWork(material),
      vault: storedVault(state, sessionKey)
    });
    const next = await updateWalletState((current) => {
      if (generation !== sessionGeneration || networkContext(current) !== network || current.accounts?.length !== state.accounts?.length)
        throw new Error("wallet changed while looking for its accounts");
      return withNetworkFacts(current, facts);
    });
    if (facts.contradiction) oddNetwork = network;
    else if (oddNetwork === network) oddNetwork = null;
    return { changed: JSON.stringify(next) !== before, contradiction: facts.contradiction };
  });
}

/** The active account on its way to new keys. */
export type WalletUpgrade = AccountUpgradeStatus & {
  publicKey: string;
  /** Names of the other accounts that still need their new keys. */
  others: string[];
  /** What the network answered to the last try. */
  error?: string;
};

/** The active account on its way to other keys than those of the recovery phrase. */
export type WalletKeyChange = KeyChangeStatus & { publicKey: string; error?: string };
type NewKeysStep = (vault: AccountUpgradeVault, sender: string, privateKey: string) => Promise<unknown>;

// Shared across controller instances so a lock invalidates every pending reader.
let sessionGeneration = 0;
export const privateSessionGeneration = () => sessionGeneration;
const sessionOperations = new OperationQueue();

// Only the signer that a local identity check made is reusable. Session, stored state,
// signing authority and the actual transaction signature are checked afresh.
let verifiedIdentity: { context: string; signer: WalletSigner | null } | undefined;

function verifiedSigner(state: StoredWalletState, privateKey: string, session: StoredUnlockedSession, generation: number): WalletSigner | null {
  const context = JSON.stringify([
    state.publicKey, state.encryptedPrivateKey, state.encryptedAccountVault,
    bytesToHex(sha256Digest(sessionKeyBytes(session.sessionKey)))
  ]);
  if (verifiedIdentity?.context === context) return verifiedIdentity.signer;
  const signer = identitySigner(state, privateKey, session.sessionKey);
  if (generation === sessionGeneration) verifiedIdentity = { context, signer };
  return signer;
}

/** The secret of the address in use. Without one, a key that is always there checks the session key. */
async function secretInUse(state: StoredWalletState, sessionKey: string): Promise<string> {
  if (state.encryptedPrivateKey) return decryptPrivateKeyWithSessionKey(state.encryptedPrivateKey, sessionKey);
  await decryptPrivateKeyWithSessionKey(state.accounts![0]!.encryptedPrivateKey, sessionKey);
  return "";
}

async function clearStoredSession(generation: number): Promise<void> {
  await sessionOperations.run(async () => {
    if (generation === sessionGeneration) {
      verifiedIdentity = undefined;
      await store.clearUnlockedSession();
    }
  });
}

async function decryptUnlockedWalletMaterial(
  state: StoredWalletState,
  session: StoredUnlockedSession,
  generation: number
): Promise<UnlockedWalletMaterial> {
  decodeWalletEncryptionSalt(state.walletEncryption);
  const privateKey = await secretInUse(state, session.sessionKey);
  const signer = verifiedSigner(state, privateKey, session, generation);
  const mnemonic = state.encryptedMnemonic
    ? await decryptMnemonicWithSessionKey(state.encryptedMnemonic, session.sessionKey)
    : undefined;
  return { state, privateKey, signer, mnemonic, sessionKey: session.sessionKey, expiresAt: session.expiresAt };
}

function sessionIsLive(session: StoredUnlockedSession | null): session is StoredUnlockedSession {
  return session !== null && session.expiresAt > Date.now();
}

export async function loadUnlockedWalletMaterial(): Promise<UnlockedWalletMaterial | null> {
  const generation = sessionGeneration;
  await sessionOperations.settled();
  if (generation !== sessionGeneration) return null;
  const [state, session] = await Promise.all([
    store.loadState(),
    store.loadUnlockedSession(),
  ]);
  if (generation !== sessionGeneration) return null;
  if (!state || !sessionIsLive(session)) {
    verifiedIdentity = undefined;
    if (session) {
      await clearStoredSession(generation);
    }
    return null;
  }

  try {
    const material = await decryptUnlockedWalletMaterial(state, session, generation);
    if (generation !== sessionGeneration) return null;
    if (!sessionIsLive(session)) {
      verifiedIdentity = undefined;
      return null;
    }
    return material;
  } catch {
    await clearStoredSession(generation);
    return null;
  }
}

/** Counts the auto-lock time from now on. Null when the wallet is locked, or is being locked. */
export async function extendUnlockedSession(): Promise<number | null> {
  const generation = sessionGeneration;
  return sessionOperations.run(async () => {
    const prefs = await loadPreferences();
    const session = await store.loadUnlockedSession();
    if (generation !== sessionGeneration || !sessionIsLive(session)) return null;
    const expiresAt = sessionExpiry(prefs, Date.now());
    await store.saveUnlockedSession({ ...session, expiresAt });
    return expiresAt;
  });
}

export function createWalletController() {
  let accountDraft: { context: string; draft: MasterAccountTransitionDraft; operation: AccountOperation; authority?: string | AccountBackup } | null = null;
  let accountBusy = false;
  let unlockedMnemonic: string | null = null;
  let unlockedSessionKey: string | null = null;
  let handLocked = false;

  async function persistSession(): Promise<void> {
    if (!unlockedSessionKey) {
      throw new Error("cannot persist a locked wallet session");
    }
    const generation = sessionGeneration;
    const sessionKey = unlockedSessionKey;
    const isCurrent = () => generation === sessionGeneration && unlockedSessionKey === sessionKey;
    await sessionOperations.run(async () => {
      const prefs = await loadPreferences();
      if (!isCurrent()) throw new Error("wallet locked or changed during session save");
      await store.saveUnlockedSession({
        version: 2,
        sessionKey,
        expiresAt: sessionExpiry(prefs, Date.now())
      });
      if (!isCurrent()) {
        await store.clearUnlockedSession();
        throw new Error("wallet locked or changed during session save");
      }
      handLocked = false;
    });
  }

  async function restoreSession(): Promise<boolean> {
    const generation = sessionGeneration;
    // In-memory secrets do not extend a persisted session's authorization.
    const material = await loadUnlockedWalletMaterial();
    if (generation !== sessionGeneration) return false;
    if (!material) {
      await clearSession();
      return false;
    }
    unlockedMnemonic = material.mnemonic ?? null;
    unlockedSessionKey = material.sessionKey;
    return true;
  }

  async function clearSession(): Promise<void> {
    sessionGeneration++;
    verifiedIdentity = undefined;
    accountDraft = null;
    unlockedMnemonic = null;
    unlockedSessionKey = null;
    await sessionOperations.run(() => store.clearUnlockedSession());
  }

  async function sessionKeyForState(
    state: StoredWalletState,
    password: string
  ): Promise<string> {
    return deriveWalletSessionKey(password, state.walletEncryption);
  }

  async function decryptMnemonicForState(
    state: StoredWalletState,
    password: string
  ): Promise<string> {
    if (!state.encryptedMnemonic) {
      throw new Error("no mnemonic stored");
    }
    return decryptMnemonicWithSessionKey(
      state.encryptedMnemonic,
      await sessionKeyForState(state, password)
    );
  }

  async function unlockWithSessionKeyForState(
    state: StoredWalletState,
    sessionKey: string,
    generation = sessionGeneration
  ): Promise<void> {
    identitySigner(state, await secretInUse(state, sessionKey), sessionKey);

    let mnemonic: string | null = null;
    if (state.encryptedMnemonic) {
      try {
        mnemonic = await decryptMnemonicWithSessionKey(
          state.encryptedMnemonic,
          sessionKey
        );
      } catch {
        mnemonic = null;
      }
    } else {
      mnemonic = null;
    }

    if (generation !== sessionGeneration) throw new Error("wallet locked during unlock");
    unlockedSessionKey = sessionKey;
    unlockedMnemonic = mnemonic;
    await persistSession();
  }

  /** One step of the active account to new keys. `tell`: a refusal by the network is part of the answer, not an error. */
  function runNewKeys<S extends { state: string }>(
    step: NewKeysStep, tell: boolean, look: (vault: AccountUpgradeVault, sender: string, accounts: StoredWalletAccount[]) => Promise<S>
  ): Promise<S & { publicKey: string; error?: string }> {
    return accountOperations.run(async () => {
      const { material, client, chainId } = await openNetwork();
      const publicKey = requireAddress(material.state);
      await chainId();
      const vault = mobileAccountVault(material, client);
      const error = await step(vault, publicKey, material.privateKey).then(() => undefined, (cause: unknown) => {
        if (tell && cause instanceof UpgradeError) return cause.message;
        throw cause;
      });
      const status = await look(vault, publicKey, material.state.accounts ?? []);
      return { publicKey, ...status, ...(error && status.state === "open" ? { error } : {}) };
    });
  }

  function runUpgrade(step: NewKeysStep, tell = false): Promise<WalletUpgrade> {
    return runNewKeys(step, tell, async (vault, sender, accounts) => {
      const status = await vault.upgradeStatus(sender);
      const waiting = status.state === "none" ? [] : await vault.waitingAccounts(accounts.map((account) => account.publicKey).filter((key) => key !== sender));
      return { others: accounts.filter((account) => waiting.includes(account.publicKey)).map(({ name }) => name), ...status };
    });
  }

  function runKeyChange(step: NewKeysStep, tell = false): Promise<WalletKeyChange> {
    return runNewKeys(step, tell, (vault, sender) => vault.keyChangeStatus(sender));
  }

  async function exportWallet(password: string): Promise<WalletBackup> {
    const state = await store.loadState();
    if (!state) {
      throw new Error("no wallet");
    }
    await restoreSession();
    const sessionKey = unlockedSessionKey;
    if (!sessionKey) {
      throw new Error("wallet is locked");
    }

    const backup: WalletBackupPayload = {
      privateProfiles: state.privateProfiles,
      version: 1,
      type: state.seedSource,
      accounts: await Promise.all((state.accounts ?? []).map(async account => ({ index: account.index, name: account.name, publicKey: account.publicKey, privateKey: await decryptPrivateKeyWithSessionKey(account.encryptedPrivateKey, sessionKey), newAccountNumber: account.newAccount?.number }))),
      knownChains: state.knownChains,
      accountVault: storedVault(state, sessionKey) ?? undefined,
      activeAccountIndex: state.activeAccountIndex ?? 0,
      activeNetworkId: state.activeNetworkId,
      networkPresets: state.networkPresets.filter((preset) => !preset.builtin),
      watchedAssets: state.watchedAssets,
      assetNetworkStates: state.assetNetworkStates
    };

    if (state.encryptedMnemonic) {
      backup.mnemonic = await decryptMnemonicWithSessionKey(
        state.encryptedMnemonic,
        sessionKey
      );
    } else {
      backup.privateKey = await decryptPrivateKeyWithSessionKey(state.accounts![0]!.encryptedPrivateKey, sessionKey);
    }

    return encryptWalletBackupPayload(backup, password);
  }

  /** The address to show to a payer: only one whose XIAN this wallet can move again. */
  async function receiveAddress(): Promise<string> {
    const { material, client, chainId } = await openNetwork();
    const generation = sessionGeneration, { state } = material;
    await chainId();
    const address = requireAddress(state);
    // What was learned holds, also against a node that says something else.
    if (oddNetwork === networkContext(state)) return address;
    const vault = mobileAccountVault(material, client);
    const upgrade = await vault.upgradeStatus(address);
    const lost = upgrade.state !== "open" && upgrade.state !== "sent" ? upgradeNotice(upgrade) : null;
    if (lost) throw new Error(lost.text);
    if (upgrade.state === "none" && await vault.reconcile(address) !== "active") {
      await vault.assertLegacyMessageSigning(address);
      if (getPublicKey(material.privateKey) !== address) throw new Error("This network doesn't know this account. Don't use its address here.");
    }
    const latest = await loadUnlockedWalletMaterial();
    if (generation !== sessionGeneration || !latest || accountContext(latest.state) !== accountContext(state))
      throw new Error("wallet changed while checking the receive address");
    return address;
  }

  return {
    exportWallet,
    addNewAccounts,
    meetNetwork,

    /** Where the active account stands on its way to new keys, and goes on where it stopped. */
    getUpgrade: () => runUpgrade((vault, sender) => vault.resendUpgrade(sender), true),

    /** A backup file of the whole wallet with the new keys of the active account. */
    async saveUpgradeBackup(password: string): Promise<WalletBackup> {
      const problem = newPasswordProblem(password, password);
      if (problem) throw new Error(problem);
      await runUpgrade((vault, sender) => vault.prepareUpgrade(sender));
      return exportWallet(password);
    },

    /** The file that the holder opened again. */
    async confirmUpgradeBackup(file: WalletBackup, password: string): Promise<WalletUpgrade> {
      const { accountVault } = await decryptWalletBackup(file, password);
      return runUpgrade((vault, sender) => vault.confirmUpgradeBackup(sender, accountVault ? parseAccountVault(accountVault) : null));
    },

    /** Signs with the old key and sends, for the cost that the holder saw. */
    sendUpgrade: (cost: string) => runUpgrade((vault, sender, privateKey) => vault.sendUpgrade(sender, privateKey, cost)),

    /** Whether the active account can get other keys than those of the recovery phrase, and goes on where that stopped. */
    getKeyChange: () => runKeyChange((vault, sender) => vault.resendUpgrade(sender), true),

    /** The master backup file with the other keys. */
    async saveKeyChangeBackup(password: string): Promise<string> {
      const problem = newPasswordProblem(password, password);
      if (problem) throw new Error(problem);
      let file = "";
      await runKeyChange(async (vault, sender) => { file = await exportAccountMaster(await vault.prepareKeyChange(sender), password); });
      return file;
    },

    /** The file that the holder opened again. */
    confirmKeyChange: (file: string, password: string) => runKeyChange((vault, sender) => vault.confirmKeyChange(sender, file, password)),

    /** Signs with the authority of the recovery phrase and sends, for the cost that the holder saw. */
    sendKeyChange: (cost: string) => runKeyChange((vault, sender) => vault.sendKeyChange(sender, cost)),

    /** Takes the current keys of the active account from the file that was saved when they were changed. */
    openChangedKeys: (file: string, password: string) => runUpgrade((vault, sender) => vault.openFile(sender, file, password, decryptWalletBackup)),

    async accountSecurity(input: { action: "begin" | "export" | "verify" | "submit" | "status" | "retry" | "restore" | "activate" | "archive" | "receive"; operation?: AccountOperation; role?: AccountKeyRole; file?: string; password?: string; sender?: string }): Promise<unknown> {
      // Looking at the receive address waits its turn: pages ask again whenever the node comes or goes.
      const onlyLooks = input.action === "receive";
      if (accountBusy && !onlyLooks) throw new Error("account operation in progress");
      accountBusy ||= !onlyLooks;
      return accountOperations.run(async () => { try {
        if (onlyLooks) return await receiveAddress();
        const generation = sessionGeneration;
        const { material, client, chainId: serving } = await openNetwork();
        const { state } = material, chainId = await serving();
        const vault = mobileAccountVault(material, client), sender = input.sender || state.publicKey;
        if (input.action === "begin") {
          accountDraft = null;
          const operation = input.operation ?? "enroll";
          if (operation === "enroll" && sender !== state.publicKey) throw new Error("enrollment must use the exact selected account address");
          if (operation === "enroll" && (await vault.policy()).lists_accounts) throw new Error('Use "Protect your account" on the home page for this account.');
          let authority: string | AccountBackup = material.privateKey;
          let target = sender;
          if (operation === "rotate" || operation === "recover") {
            if (!input.file) throw new Error("Open the current master or recovery backup to replace account keys.");
            authority = await vault.readCredential(input.file, input.password ?? "", "recovery", sender, decryptWalletBackup);
            target = authority.sender;
            if (operation === "rotate" && target !== sender) throw new Error("backup belongs to another account");
            if (authority.chain_id !== chainId) throw new Error("backup belongs to another chain");
            if (canonicalAccountJson(authority.record) !== canonicalAccountJson(await vault.record(target))) throw new Error("backup is not the current recovery authority for this account");
          }
          const draft = await vault.begin(target, operation);
          const latest = await loadUnlockedWalletMaterial();
          if (generation !== sessionGeneration || !latest || latest.sessionKey !== material.sessionKey || accountContext(latest.state) !== accountContext(state)) throw new Error("wallet locked or changed during account operation");
          accountDraft = { context: accountContext(state), draft, operation, authority };
          return { sender: draft.active.sender, ready: false };
        }
        if (input.action === "status") return { sender, status: await vault.reconcile(sender) };
        if (input.action === "retry") return vault.retry(sender);
        if (input.action === "archive") { await vault.archivePending(sender); return { sender, status: "attempt archived; its keys are retained in case it commits later" }; }
        if (input.action === "restore" || input.action === "activate") {
          const backup = input.action === "restore" ? await vault.readCredential(input.file ?? "", input.password ?? "", "active", sender, decryptWalletBackup) : await vault.active(sender);
          if (input.action === "restore") await vault.importActive(backup);
          const encryptedPrivateKey = await encryptPrivateKeyWithSessionKey(backup.secret.ed25519_seed, material.sessionKey);
          await updateWalletState((current) => {
            if (generation !== sessionGeneration || accountContext(current) !== accountContext(state)) throw new Error("wallet locked or changed during account activation");
            const accounts = current.accounts ?? [], known = accountWith(accounts, backup.sender);
            const account = known ?? { index: freePlace(accounts).index, name: input.action === "activate" ? "Hybrid account" : "Recovered account", publicKey: backup.sender, encryptedPrivateKey, newAccount: null };
            const next = withUsableAddress({ ...current, accounts: known ? accounts : [...accounts, account] }, chainId, account.publicKey);
            return withShownAddress(next, { index: account.index, address: backup.sender });
          });
          return { sender: backup.sender, status: "active" };
        }
        const current = accountDraft;
        if (!current) throw new Error("start a new transition; no transaction was submitted");
        if (current.context !== accountContext(state)) throw new Error("wallet changed during backup verification; start a new transition");
        if (current.draft.active.chain_id !== chainId) throw new Error("network changed during backup verification");
        const assertDraftContext = async () => {
          const latest = await loadUnlockedWalletMaterial();
          if (generation !== sessionGeneration || accountDraft !== current || !latest ||
              latest.sessionKey !== material.sessionKey || accountContext(latest.state) !== current.context)
            throw new Error("wallet locked or changed during master backup operation");
        };
        if (input.action === "export") {
          const file = await current.draft.exportMasterBackup(input.password ?? "");
          await assertDraftContext();
          return file;
        }
        if (input.action === "verify") {
          await current.draft.verifyMasterBackup(input.file ?? "", input.password ?? "");
          await assertDraftContext();
          return { ready: current.draft.ready };
        }
        if (input.action === "submit") { try { return await vault.submit(current.draft, current.operation, current.authority); } finally { accountDraft = null; } }
        throw new Error("unsupported account action");
      } finally { if (!onlyLooks) accountBusy = false; } });
    },
    async createWallet(opts: {
      password: string;
      mnemonic?: string;
      privateKey?: string;
      networkName?: string;
      chainId?: string;
      rpcUrl?: string;
      dashboardUrl?: string;
      allowInsecureHttp?: boolean;
    }): Promise<{ mnemonic?: string }> {
      const privateKey = normalizePrivateKeyInput(opts.privateKey);
      const phraseIsNew = !privateKey && !opts.mnemonic;
      const mnemonic = privateKey ? undefined
        : phraseIsNew ? generateMnemonic(wordlist, 128) : normalizeMnemonic(opts.mnemonic!) ?? undefined;
      if (!privateKey && !mnemonic) {
        throw new Error(INVALID_PHRASE);
      }
      const { walletEncryption, sessionKey } = await createWalletSessionKey(
        opts.password
      );
      const encrypt = (secret: string) => encryptPrivateKeyWithSessionKey(secret, sessionKey);
      const encryptedMnemonic = mnemonic
        ? await encryptMnemonicWithSessionKey(mnemonic, sessionKey)
        : undefined;

      await letScreenPaint();
      const account = privateKey
        ? { ...freePlace([], 0), newAccount: null, publicKey: getPublicKey(privateKey), encryptedPrivateKey: await encrypt(privateKey) }
        : await nextAccount([], await mnemonicToSeed(mnemonic!), encrypt);

      const DEFAULT_RPC_URL = "http://127.0.0.1:26657";
      const DEFAULT_DASHBOARD_URL = "http://127.0.0.1:8080";

      const setupRpcUrl = opts.rpcUrl?.trim() || DEFAULT_RPC_URL;
      const setupDashboardUrl = opts.dashboardUrl?.trim() || DEFAULT_DASHBOARD_URL;
      const setupAllowInsecureHttp = opts.allowInsecureHttp === true;
      assertRpcTransportAllowed(setupRpcUrl, setupAllowInsecureHttp);

      const localPreset = {
        id: "xian-local",
        name: "Local node",
        rpcUrl: DEFAULT_RPC_URL,
        dashboardUrl: DEFAULT_DASHBOARD_URL,
        allowInsecureHttp: false,
        builtin: true
      };

      const chainId = opts.chainId?.trim() || undefined;
      const useLocalPreset =
        !chainId &&
        setupRpcUrl === localPreset.rpcUrl &&
        setupDashboardUrl === (localPreset.dashboardUrl ?? "");

      const customPreset = useLocalPreset
        ? undefined
        : {
            id: `custom-${Date.now()}`,
            name: opts.networkName?.trim() || "Custom network",
            rpcUrl: setupRpcUrl,
            dashboardUrl: setupDashboardUrl,
            chainId,
            allowInsecureHttp: setupAllowInsecureHttp,
          };

      const activePreset = customPreset ?? localPreset;
      const networkPresets = customPreset
        ? [localPreset, customPreset]
        : [localPreset];

      const state: StoredWalletState = {
        publicKey: "",
        encryptedPrivateKey: "",
        phraseIsNew,
        encryptedMnemonic,
        walletEncryption,
        seedSource: mnemonic ? "mnemonic" : "privateKey",
        mnemonicWordCount: mnemonic ? mnemonic.split(" ").length : undefined,
        accounts: [account],
        activeAccountIndex: 0,
        rpcUrl: activePreset.rpcUrl,
        dashboardUrl: activePreset.dashboardUrl,
        activeNetworkId: activePreset.id,
        networkPresets,
        watchedAssets: [{ contract: "currency", name: "Xian", symbol: "XIAN", decimals: 8 }],
        assetNetworkStates: {
          [activePreset.id]: {
            currency: {
              status: "available"
            }
          }
        },
        trustedDappPolicies: [],
        connectedOrigins: [],
        createdAt: new Date().toISOString()
      };

      await store.clearBiometricSessionKey();
      await store.replaceState(state);

      unlockedMnemonic = mnemonic ?? null;
      unlockedSessionKey = sessionKey;
      await persistSession();

      return { mnemonic };
    },

    async unlock(password: string): Promise<void> {
      const generation = sessionGeneration;
      const state = await store.loadState();
      if (!state) {
        throw new Error("no wallet configured");
      }
      const sessionKey = await sessionKeyForState(state, password);
      await unlockWithSessionKeyForState(state, sessionKey, generation);
    },

    async unlockWithBiometrics(): Promise<void> {
      const generation = sessionGeneration;
      const state = await store.loadState();
      if (!state) {
        throw new Error("no wallet configured");
      }
      const biometricSession = await store.loadBiometricSessionKey();
      // It opens every account of the wallet. The key of another wallet fails to decrypt this one.
      if (!biometricSession) {
        throw new Error("biometric unlock is not enabled");
      }
      decodeWalletEncryptionSalt(state.walletEncryption);
      await unlockWithSessionKeyForState(state, biometricSession.sessionKey, generation);
    },

    async isBiometricUnlockEnabled(): Promise<boolean> {
      return store.isBiometricUnlockEnabled();
    },

    async enableBiometricUnlock(): Promise<void> {
      const state = await store.loadState();
      if (!state) {
        throw new Error("no wallet configured");
      }
      if (!(await restoreSession()) || !unlockedSessionKey) {
        throw new Error("wallet must be unlocked");
      }
      await store.saveBiometricSessionKey({
        sessionKey: unlockedSessionKey,
        enabledAt: Date.now(),
      });
    },

    async disableBiometricUnlock(): Promise<void> {
      await store.clearBiometricSessionKey();
    },

    async lock(): Promise<void> {
      handLocked = true;
      await clearSession();
    },

    /** Locked by the person rather than by time: only they open it again. */
    lockedByHand: (): boolean => handLocked,

    async isUnlocked(): Promise<boolean> {
      return restoreSession();
    },

    /**
     * Adds the next account of the recovery phrase and uses it. A wallet that came from a private
     * key has no phrase yet: it gets one, which the holder has to save.
     */
    async addAccount(): Promise<{ mnemonic?: string }> {
      await restoreSession();
      const sessionKey = unlockedSessionKey, state = await store.loadState();
      if (!sessionKey || !state) {
        throw new Error("wallet must be unlocked");
      }
      const generated = state.encryptedMnemonic ? undefined : generateMnemonic(wordlist, 128);
      const mnemonic = generated ?? await decryptMnemonicWithSessionKey(state.encryptedMnemonic!, sessionKey);
      const phrase = generated && {
        encryptedMnemonic: await encryptMnemonicWithSessionKey(generated, sessionKey),
        phraseIsNew: true, seedSource: "mnemonic" as const, mnemonicWordCount: 12
      };
      await letScreenPaint();
      const account = await nextAccount(state.accounts!, await mnemonicToSeed(mnemonic), (secret) => encryptPrivateKeyWithSessionKey(secret, sessionKey));

      // Making the key takes a while on a phone. The account joins the wallet as it is by now.
      await updateWalletState((current) => {
        if (current.encryptedMnemonic !== state.encryptedMnemonic || current.accounts!.some(({ index }) => index === account.index)) {
          throw new Error("another account was added at the same time; try again");
        }
        return withShownAddress({ ...current, ...phrase, accounts: [...current.accounts!, account] }, { index: account.index });
      });
      unlockedMnemonic = mnemonic;
      return { mnemonic: generated };
    },

    /** Uses another account, or the other address of one that has two on this network. */
    async switchAccount(index: number, address?: string): Promise<void> {
      await updateWalletState((state) => {
        if (!state.accounts?.some((account) => account.index === index)) {
          throw new Error("account not found");
        }
        return withShownAddress(state, { index, address });
      });
    },

    async renameAccount(index: number, name: string): Promise<void> {
      await updateWalletState((state) => {
        const accounts = state.accounts ?? [];
        if (!accounts.some((account) => account.index === index)) {
          throw new Error("account not found");
        }
        if (accounts.some((account) => account.index !== index && account.name.toLowerCase() === name.toLowerCase())) {
          throw new Error(`An account named "${name}" already exists`);
        }
        return { ...state, accounts: accounts.map((account) => account.index === index ? { ...account, name } : account) };
      });
    },

    async removeAccount(index: number): Promise<void> {
      if (index === 0) {
        throw new Error("cannot remove primary account");
      }
      await updateWalletState((state) => ({
        ...state, accounts: state.accounts?.filter((account) => account.index !== index)
      }));
    },

    async revealMnemonic(password: string): Promise<string> {
      const state = await store.loadState();
      if (!state?.encryptedMnemonic) {
        throw new Error("no mnemonic stored");
      }
      return decryptMnemonicForState(state, password);
    },

    async revealPrivateKey(password: string): Promise<string> {
      const state = await store.loadState();
      if (!state) {
        throw new Error("no wallet");
      }
      const account = privateKeyAccount(state);
      if (!account) throw new Error("This account has no private key. Your recovery phrase or a backup file brings it back.");
      return decryptPrivateKeyWithSessionKey(account.encryptedPrivateKey, await sessionKeyForState(state, password));
    },

    async importWalletBackup(backup: WalletBackup, password: string): Promise<void> {
      const decryptedBackup = await decryptWalletBackup(backup, password);
      let mnemonic: string | undefined;
      let primaryKey: string;

      if (decryptedBackup.type === "mnemonic" && decryptedBackup.mnemonic) {
        mnemonic = normalizeMnemonic(decryptedBackup.mnemonic) ?? undefined;
        if (!mnemonic) {
          throw new Error(INVALID_PHRASE);
        }
        primaryKey = await derivePrivateKeyFromMnemonic(mnemonic, 0);
      } else if (decryptedBackup.privateKey) {
        primaryKey = normalizePrivateKeyInput(decryptedBackup.privateKey) as string;
      } else {
        throw new Error("backup must contain a mnemonic or private key");
      }

      const { walletEncryption, sessionKey } = await createWalletSessionKey(
        password
      );
      const nowIso = new Date().toISOString();
      const encryptedMnemonic = mnemonic
        ? await encryptMnemonicWithSessionKey(mnemonic, sessionKey)
        : undefined;

      const accountEntries = decryptedBackup.accounts;
      if (!accountEntries || accountEntries.length === 0) {
        throw new Error("backup must contain at least one account");
      }

      const encryptedAccountVault = decryptedBackup.accountVault ? encryptWithKey(canonicalAccountJson(parseAccountVault(decryptedBackup.accountVault)), sessionKeyBytes(sessionKey)) : undefined;
      const accounts: StoredWalletState["accounts"] = [];
      const phraseSeed = mnemonic ? await mnemonicToSeed(mnemonic) : null;
      const encrypt = (secret: string) => encryptPrivateKeyWithSessionKey(secret, sessionKey);
      for (const entry of accountEntries) {
        const key = entry.privateKey ?? (mnemonic
          ? await derivePrivateKeyFromMnemonic(mnemonic, entry.index)
          : primaryKey);
        const publicKey = entry.publicKey ?? getPublicKey(key);
        identitySigner({ publicKey, encryptedAccountVault }, key, sessionKey);
        accounts.push({
          index: entry.index,
          publicKey,
          encryptedPrivateKey: await encrypt(key),
          name: entry.name,
          // Files of earlier versions don't say it: then the wallet finds out by itself.
          ...(phraseSeed && entry.newAccountNumber !== undefined && { newAccount: await newAccountOf(phraseSeed, entry.newAccountNumber, encrypt) }),
        });
      }

      const activeAccount =
        accounts.find((account) => account.index === decryptedBackup.activeAccountIndex) ??
        accounts[0];
      if (!activeAccount) {
        throw new Error("backup must contain at least one account");
      }

      const localPreset = {
        id: "xian-local",
        name: "Local node",
        rpcUrl: "http://127.0.0.1:26657",
        dashboardUrl: "http://127.0.0.1:8080",
        allowInsecureHttp: false,
        builtin: true,
      };
      const networkPresets: StoredWalletState["networkPresets"] = [localPreset];
      for (const preset of decryptedBackup.networkPresets ?? []) {
        if (!networkPresets.some((existing) => existing.id === preset.id)) {
          assertRpcTransportAllowed(preset.rpcUrl, preset.allowInsecureHttp);
          networkPresets.push({
            ...preset,
            allowInsecureHttp: preset.allowInsecureHttp === true,
          });
        }
      }
      const activePreset =
        networkPresets.find((preset) => preset.id === decryptedBackup.activeNetworkId) ??
        networkPresets[0];
      if (!activePreset) {
        throw new Error("backup must contain at least one network preset");
      }

      const watchedAssets =
        decryptedBackup.watchedAssets && decryptedBackup.watchedAssets.length > 0
          ? decryptedBackup.watchedAssets
          : [{ contract: "currency", name: "Xian", symbol: "XIAN", decimals: 8 }];
      await clearSession();
      await store.clearBiometricSessionKey();
      await store.replaceState({
        publicKey: "",
        encryptedPrivateKey: "",
        knownChains: parseKnownChains(decryptedBackup.knownChains),
        encryptedAccountVault,
        encryptedMnemonic,
        walletEncryption,
        seedSource: decryptedBackup.type,
        mnemonicWordCount: mnemonic ? mnemonic.split(" ").length : undefined,
        accounts,
        activeAccountIndex: activeAccount.index,
        rpcUrl: activePreset.rpcUrl,
        dashboardUrl: activePreset.dashboardUrl,
        activeNetworkId: activePreset.id,
        networkPresets,
        watchedAssets,
        assetNetworkStates: decryptedBackup.assetNetworkStates,
        privateProfiles: parsePrivateProfiles(decryptedBackup.privateProfiles),
        trustedDappPolicies: [],
        connectedOrigins: [],
        createdAt: nowIso,
      });

      unlockedMnemonic = mnemonic ?? null;
      unlockedSessionKey = sessionKey;
      await persistSession();
    },

    async removeWallet(): Promise<void> {
      await clearSession();
      await store.clearBiometricSessionKey();
      await store.clearState();
    },

    getPublicKey,
    derivePrivateKeyFromMnemonic
  };
}
