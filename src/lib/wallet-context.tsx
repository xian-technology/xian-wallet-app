import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { activeChain, missingAddressText, privateKeyAccount, shownAccounts, uncheckedAddressText, type NamedAccount, type ShownWalletAccount } from "@xian-tech/client";

import { Platform, View } from "react-native";

import { reportStorageFailure } from "./storage-health";
import { NewerWalletDataError } from "./newer-wallet";
import { observeWalletSession, onUse, type SessionDeadline } from "./session-expiry";
import {
  type StoredWalletState,
  type Contact,
  loadWalletState,
  loadContacts,
  saveContacts,
  updateWalletState,
} from "./storage";
import { createWalletController, extendUnlockedSession, loadUnlockedWalletMaterial, type WalletUpgrade } from "./wallet-controller";
import { XianRpcClient } from "./rpc-client";
import { DEFAULT_PREFERENCES, loadPreferences, savePreferences, type AutoLockMinutes, type Preferences } from "./preferences";
import { applyTheme } from "../theme";
import {
  activityNetworkKey,
  makeLocalActivityTx,
  saveLocalActivityTx,
  type SubmittedActivityTx,
} from "./local-activity";
import type { TxHistoryRecord } from "./rpc-client";
import { updateAssetNetworkState, visibleAssetsForActiveNetwork } from "./assets";
import { loadMissingAssetIcons } from "./asset-icons";
import { rpcClientForState } from "./network-client";
import { formatBalance } from "./format";
import { successTap } from "./haptics";
import { toastTime } from "./toast-time";
import type { ReceivedAmount } from "./transfer-feed";
import { useAccountProfile } from "./use-account-profile";
import { useLiveBalances } from "./use-live-balances";
import { useStakeToFetch } from "./use-stake-to-fetch";
import { useUpgrade } from "./use-upgrade";
import { useNetworkAccounts, type AddressState } from "./use-network-accounts";
import { useNetworkStatus, type NetworkStatus } from "./use-network-status";

export type { StoredWalletState, Contact };

/** An account may be listed twice, with its old and its new address. */
export type WalletAccount = ShownWalletAccount;

/** Whose balances these are. */
const balanceOwner = ({ publicKey, activeNetworkId, rpcUrl }: Pick<WalletState, "publicKey" | "activeNetworkId" | "rpcUrl">) =>
  JSON.stringify([publicKey || null, activeNetworkId, rpcUrl]);

const addressState = ({ publicKey, addressUnchecked }: Pick<WalletState, "publicKey" | "addressUnchecked">): AddressState =>
  publicKey === undefined ? "none" : addressUnchecked ? "unchecked" : "checked";

export interface WalletState {
  loading: boolean;
  hasWallet: boolean;
  unlocked: boolean;
  /** The address in use on the active network. */
  publicKey?: string;
  /** Why there is none. */
  missingAddress?: string;
  /** Whether the network has not confirmed the address yet. The holder may share it already. */
  addressUnchecked?: boolean;
  /** Whether a private key belongs to the account in use. */
  hasPrivateKey?: boolean;
  accounts: WalletAccount[];
  activeAccountIndex: number;
  seedSource?: "privateKey" | "mnemonic";
  rpcUrl: string;
  dashboardUrl?: string;
  activeNetworkId?: string;
  activeNetworkName?: string;
  /** The chain of the active network as far as the wallet ever learned it, also while the node is away. */
  knownChainId?: string;
  networkPresets: StoredWalletState["networkPresets"];
  watchedAssets: StoredWalletState["watchedAssets"];
  assetNetworkStates: NonNullable<StoredWalletState["assetNetworkStates"]>;
  trustedDappPolicies: NonNullable<StoredWalletState["trustedDappPolicies"]>;
  assetBalances: Record<string, string | null>;
  balancesLoading: boolean;
  contacts: Contact[];
  /** A newer version of the app saved the wallet; this one can only ask for the update. */
  needsUpdate?: boolean;
}

export interface ActivityRefreshRequest {
  networkKey: string;
  localTx?: TxHistoryRecord;
}

export type ToastTone = "success" | "danger" | "warning" | "info";
export type ToastIcon = ToastTone | "none";

export interface ToastAction {
  label: string;
  url: string;
}

export interface ToastOptions {
  detail?: string;
  action?: ToastAction;
  icon?: ToastIcon;
  duration?: number;
}

export type ToastMessage = ({
  message: string;
  tone: ToastTone;
} & ToastOptions) | null;

export interface WalletContextValue {
  state: WalletState;
  sessionDeadline: SessionDeadline;
  networkStatus: NetworkStatus;
  checkNetwork: () => Promise<NetworkStatus>;
  /** The account in use, by its name on the network. */
  accountProfile: NamedAccount | null;
  /** Taken out stake that is free and waits to be moved to the wallet, in XIAN. */
  stakeToFetch: string | null;
  /** Where an account from the old network stands on its way to new keys; null until the network answered. */
  upgrade: WalletUpgrade | null;
  checkUpgrade: () => Promise<WalletUpgrade | null>;
  /** The node says something else about accounts than was learned before. */
  nodeWarning?: string;
  refresh: () => Promise<void>;
  refreshBalances: () => Promise<void>;
  setContacts: (contacts: Contact[]) => Promise<void>;
  rpc: XianRpcClient;
  controller: ReturnType<typeof import("./wallet-controller").createWalletController> | null;
  toast: ToastMessage;
  showToast: (message: string, tone?: ToastTone, options?: ToastOptions) => void;
  clearToast: () => void;
  prefs: Preferences;
  updatePrefs: (update: Partial<Omit<Preferences, "autoLockMinutes">>) => Promise<void>;
  setAutoLock: (autoLockMinutes: AutoLockMinutes) => Promise<void>;
  activityRefreshRequest: ActivityRefreshRequest | null;
  notifyActivityChanged: (tx?: SubmittedActivityTx) => void;
}

const WalletContext = createContext<WalletContextValue | null>(null);

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<WalletState>({
    loading: true,
    hasWallet: false,
    unlocked: false,
    accounts: [],
    activeAccountIndex: 0,
    rpcUrl: "http://127.0.0.1:26657",
    networkPresets: [],
    watchedAssets: [],
    assetNetworkStates: {},
    trustedDappPolicies: [],
    assetBalances: {},
    balancesLoading: false,
    contacts: [],
  });

  const [controller] = useState(createWalletController);
  const [toast, setToast] = useState<ToastMessage>(null);
  const [prefs, setPrefs] = useState(DEFAULT_PREFERENCES);
  const [activityRefreshRequest, setActivityRefreshRequest] = useState<ActivityRefreshRequest | null>(null);
  const rpcRef = useRef(new XianRpcClient("http://127.0.0.1:26657"));
  const sessionDeadline = useRef(0);
  const refreshesAsked = useRef(0);
  const balancesAsked = useRef(0);
  const balancesShown = useRef(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const showToast = useCallback(
    (message: string, tone: ToastTone = "info", options: ToastOptions = {}) => {
      setToast({ message, tone, ...options });
      if (toastTimer.current) clearTimeout(toastTimer.current);
      const duration = options.duration ?? toastTime(tone, options.action);
      toastTimer.current = setTimeout(() => setToast(null), duration);
    },
    []
  );

  const clearToast = useCallback(() => {
    setToast(null);
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  const updatePrefs = useCallback(async (update: Partial<Omit<Preferences, "autoLockMinutes">>) => {
    const next = { ...prefs, ...update };
    setPrefs(next);
    await savePreferences(next);
  }, [prefs]);

  // The session takes its time from the stored setting, and is watched anew once the setting changes here.
  const setAutoLock = useCallback(async (autoLockMinutes: AutoLockMinutes) => {
    const next = { ...prefs, autoLockMinutes };
    await savePreferences(next);
    const expiresAt = await extendUnlockedSession();
    if (expiresAt) sessionDeadline.current = expiresAt;
    setPrefs(next);
  }, [prefs]);

  useEffect(() => applyTheme(prefs.theme), [prefs.theme]);

  const activityKey = activityNetworkKey(state);
  const notifyActivityChanged = useCallback((tx?: SubmittedActivityTx) => {
    const localTx = tx ? makeLocalActivityTx(tx) : null;
    if (localTx) {
      void saveLocalActivityTx(activityKey, localTx).catch(() => undefined);
    }
    setActivityRefreshRequest({
      networkKey: activityKey,
      localTx: localTx ?? undefined,
    });
  }, [activityKey]);

  const refresh = useCallback(async () => {
    const id = ++refreshesAsked.current;
    // A later refresh knows about everything that happened since, such as a lock.
    const outdated = () => id !== refreshesAsked.current;
    let walletState: StoredWalletState | null;
    try {
      walletState = await loadWalletState();
    } catch (error) {
      if (!(error instanceof NewerWalletDataError)) throw error;
      setState((prev) => ({ ...prev, loading: false, needsUpdate: true }));
      return;
    }
    const session = await loadUnlockedWalletMaterial();
    const contacts = await loadContacts();
    if (outdated()) return;

    if (walletState) rpcRef.current = rpcClientForState(walletState);

    const activePreset = walletState
      ? walletState.networkPresets.find((p) => p.id === walletState.activeNetworkId) ?? walletState.networkPresets[0]
      : undefined;

    // A touch may have moved the deadline while this was loading.
    sessionDeadline.current = session ? Math.max(sessionDeadline.current, session.expiresAt) : 0;
    setState((prev) => ({
      ...prev,
      loading: false,
      hasWallet: walletState != null,
      unlocked: sessionDeadline.current > Date.now(),
      publicKey: walletState?.publicKey || undefined,
      missingAddress: walletState ? missingAddressText(walletState) ?? undefined : undefined,
      addressUnchecked: walletState !== null && uncheckedAddressText(walletState) !== null,
      hasPrivateKey: walletState !== null && privateKeyAccount(walletState) !== null,
      accounts: walletState ? shownAccounts(walletState) : [],
      activeAccountIndex: walletState?.activeAccountIndex ?? 0,
      seedSource: walletState?.seedSource,
      rpcUrl: walletState?.rpcUrl ?? "http://127.0.0.1:26657",
      dashboardUrl: walletState?.dashboardUrl,
      activeNetworkId: walletState?.activeNetworkId,
      activeNetworkName: activePreset?.name,
      knownChainId: walletState ? activeChain(walletState) : undefined,
      networkPresets: walletState?.networkPresets ?? [],
      watchedAssets: walletState?.watchedAssets ?? [],
      assetNetworkStates: walletState?.assetNetworkStates ?? {},
      trustedDappPolicies: walletState?.trustedDappPolicies ?? [],
      assetBalances: walletState && balanceOwner(walletState) === balanceOwner(prev) ? prev.assetBalances : {},
      contacts,
    }));

    // Icons come from the node. Nothing above waits for it: a lock least of all.
    if (!walletState) return;
    const { watchedAssets, assetNetworkStates } = await loadMissingAssetIcons(walletState, (contract) =>
      rpcClientForState(walletState).getTokenMetadata(contract));
    if (outdated() || watchedAssets === walletState.watchedAssets && assetNetworkStates === walletState.assetNetworkStates) return;
    setState((prev) => ({ ...prev, watchedAssets, assetNetworkStates: assetNetworkStates ?? {} }));
  }, []);

  const refreshBalances = useCallback(async () => {
    const id = ++balancesAsked.current;
    const walletState = await loadWalletState();
    if (!walletState?.publicKey) return;

    setState((prev) => ({ ...prev, balancesLoading: true }));

    const owner = balanceOwner(walletState);
    const balanceResults = await rpcClientForState(walletState).getMultipleBalanceResults(
      walletState.publicKey,
      walletState.watchedAssets
    );
    // Answers can overtake each other: an earlier question does not undo a later one.
    if (id < balancesShown.current) return;
    balancesShown.current = id;
    const lastCheckedAt = new Date().toISOString();
    const updated = await updateWalletState((latest) =>
      balanceOwner(latest) !== owner
        ? latest
        : balanceResults.reduce(
            (next, { contract, status, error }) =>
              updateAssetNetworkState(next, contract, { status, lastCheckedAt, error }),
            latest
          ));

    // After a switch, the balances of the new owner are on their way.
    setState((prev) => balanceOwner(prev) !== owner ? prev : {
      ...prev,
      // Without an answer, what is known stays.
      assetBalances: Object.fromEntries(balanceResults.map(({ contract, status, balance }) =>
        [contract, status === "unknown" ? prev.assetBalances[contract] ?? null : balance])),
      assetNetworkStates: updated?.assetNetworkStates ?? {},
      balancesLoading: false,
    });
  }, []);

  const setContactsFn = useCallback(async (contacts: Contact[]) => {
    await saveContacts(contacts);
    setState((prev) => ({ ...prev, contacts }));
  }, []);

  useEffect(() => {
    // First: they say with which page the wallet opens.
    void loadPreferences().then(setPrefs, () => undefined).then(refresh).catch(reportStorageFailure);
  }, [refresh]);

  const [noteUse] = useState(() => onUse(() => {
    void extendUnlockedSession().then((expiresAt) => {
      if (expiresAt) sessionDeadline.current = expiresAt;
    }, () => undefined); // The time then simply runs on.
  }));

  useEffect(() => {
    const lock = () => {
      if (Platform.OS === "web") {
        // Discard the desktop session and ignore pending reads of its old deadline.
        sessionDeadline.current = 0;
        refreshesAsked.current++;
        void controller.lock();
      }
      setState((prev) => ({ ...prev, unlocked: false }));
    };
    return observeWalletSession(state.unlocked, prefs.autoLockMinutes, sessionDeadline, noteUse, lock);
  }, [controller, noteUse, state.unlocked, prefs.autoLockMinutes]);

  const open = state.unlocked && state.hasWallet && !state.loading;
  const { networkStatus, checkNetwork } = useNetworkStatus(rpcRef.current, open);
  const accountProfile = useAccountProfile(rpcRef.current, state.publicKey, state.activeNetworkId, open, state.assetBalances);
  const stakeFree = useStakeToFetch(rpcRef.current, state.publicKey, state.activeNetworkId, open, state.assetBalances);

  const reachable = open && networkStatus === "ready";
  const nodeWarning = useNetworkAccounts({
    controller, network: JSON.stringify([state.activeNetworkId, state.rpcUrl]), address: addressState(state), open, watching: reachable, refresh
  });
  const { upgrade, checkUpgrade } = useUpgrade({
    controller, account: balanceOwner(state), address: state.publicKey, watching: reachable && addressState(state) === "checked"
  });

  const announceReceived = useCallback((received: ReceivedAmount[]) => {
    const amounts = received.map(({ contract, amount }) => {
      const asset = state.watchedAssets.find((entry) => entry.contract === contract);
      return `${formatBalance(amount, asset?.decimals)} ${asset?.symbol ?? contract}`;
    });
    successTap();
    showToast(`Received ${amounts.join(", ")}`, "success");
  }, [showToast, state.watchedAssets]);

  useLiveBalances({
    rpc: rpcRef.current,
    account: balanceOwner(state),
    address: state.publicKey,
    contracts: visibleAssetsForActiveNetwork(state).map(({ contract }) => contract),
    open,
    reachable: networkStatus === "ready",
    refreshBalances,
    onReceived: announceReceived
  });

  return (
    <WalletContext.Provider
      value={{
        state,
        sessionDeadline,
        networkStatus,
        checkNetwork,
        accountProfile,
        stakeToFetch: stakeFree,
        upgrade,
        checkUpgrade,
        nodeWarning,
        refresh,
        refreshBalances,
        setContacts: setContactsFn,
        rpc: rpcRef.current,
        controller,
        toast,
        showToast,
        clearToast,
        prefs,
        updatePrefs,
        setAutoLock,
        activityRefreshRequest,
        notifyActivityChanged,
      }}
    >
      <View style={{ flex: 1 }} onTouchStart={Platform.OS === "web" ? undefined : noteUse}>{children}</View>
    </WalletContext.Provider>
  );
}

export function useWallet(): WalletContextValue {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error("useWallet must be used within WalletProvider");
  return ctx;
}
