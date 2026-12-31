import { walletDescription, watchAppLinks } from "./walletconnect-platform";

import Constants from "expo-constants";
import { Core } from "@walletconnect/core";
import {
  formatJsonRpcError,
  formatJsonRpcResult
} from "@walletconnect/jsonrpc-utils";
import { getSdkError } from "@walletconnect/utils";
import { WalletKit, type WalletKitTypes } from "@reown/walletkit";
import {
  createXianMessageSigningPayload,
  uncheckedAddressText,
  type PreparedTransaction,
  type TransactionSubmission
} from "@xian-tech/client";
import {
  assertExpectedSender,
  createXianDappPolicyForRequest,
  describeTreasuryPayout,
  findMatchingXianDappPolicy,
  isTreasuryPayoutCall,
  parseXianDappAction,
  xianChainIdFromCaip2,
  type BroadcastMode,
  type TreasuryPayoutView,
  type XianDappPolicy,
  type XianDappPolicyArgumentScope,
  type XianProviderRequest,
  type XianTransactionIntent,
  type XianUnsignedTransaction,
} from "@xian-tech/provider";

import {
  loadSentForSite,
  loadWalletState,
  saveSentForSite,
  touchTrustedDappPolicy,
  updateWalletState,
  upsertTrustedDappPolicy,
  type SiteApproval,
  type StoredWalletState,
} from "./storage";
import { parseWatchedAsset } from "./watched-asset";
import { loadUnlockedWalletMaterial, reasonNotReady } from "./wallet-controller";
import { ChainMismatchError, XianRpcClient } from "./rpc-client";
import { rpcClientForState } from "./network-client";
import {
  activityNetworkKey,
  makeLocalActivityTx,
  saveLocalActivityTx,
} from "./local-activity";
import { isUnsafeMessageToSign } from "./signing-policy";
import { SimulationFailedError } from "./simulation";
import {
  authorizeXianWalletConnectRequest,
  buildXianApprovedNamespaces,
  WalletConnectScopeError,
  walletConnectVerification,
  type WalletConnectApprovedNamespace,
  type WalletConnectSessionNamespace,
  type WalletConnectVerification,
} from "./walletconnect-policy";

const WALLETCONNECT_NATIVE_REDIRECT = "xianwallet://";
const WALLETCONNECT_ORIGIN_PREFIX = "wc:";
// A session ends seven days after its approval; this wallet never extends one.
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// How long a site's transaction is followed until the wallet looks at its effect.
const SETTLE_TIMEOUT_MS = 30_000;
const TRUSTED_DAPP_POLICY_TTL_MS = 30 * 24 * 60 * 60 * 1000;
// The answer of the browser wallet. Sites know by it that nothing was sent.
const USER_REJECTED = { code: 4100, message: "user rejected the request" };

type WalletKitClient = Awaited<ReturnType<typeof WalletKit.init>>;

interface WalletConnectMetadata {
  name?: string;
  description?: string;
  url?: string;
  icons?: string[];
}

interface WalletConnectSession {
  topic: string;
  expiry?: number;
  namespaces?: Record<string, WalletConnectSessionNamespace>;
  peer?: {
    metadata?: WalletConnectMetadata;
  };
}

export interface WalletConnectSessionSummary {
  topic: string;
  name: string;
  url?: string;
  icon?: string;
  connectedAt?: number;
}

export interface DappSessionProposal {
  id: number;
  name: string;
  description?: string;
  url?: string;
  icon?: string;
  /** What approving grants. */
  chains: string[];
  methods: string[];
  verification: WalletConnectVerification;
  raw: WalletKitTypes.SessionProposal;
}

export interface DappSessionRequest {
  id: number;
  topic: string;
  /** When the site stops waiting for the answer, in seconds. */
  expiry?: number;
  origin: string;
  sessionName: string;
  caipChainId?: string;
  chainId?: string;
  request: XianProviderRequest;
  verification: WalletConnectVerification;
  // Chi limit a transaction request will sign: null when unknown, undefined
  // for requests that do not send a transaction.
  chi?: string | null;
  // The simulation of a send-call whose site chose the chi, and the chi rate,
  // so the approval can say what the limit's unused chi costs.
  chiEstimate?: { estimated: number; supply: number };
  chiRate?: number | null;
  /** What a call about a payout of the treasury pays: its arguments only have the number. */
  payout?: TreasuryPayoutView | null;
  trustSuggestion?: {
    label: string;
    description: string;
    broadLabel: string;
    broadDescription: string;
    broadWarning: string;
    exactScope: XianDappPolicyArgumentScope;
    broadScope: XianDappPolicyArgumentScope;
  };
}

export interface WalletConnectRuntimeState {
  configured: boolean;
  sessions: WalletConnectSessionSummary[];
  proposals: DappSessionProposal[];
  requests: DappSessionRequest[];
}

const subscribers = new Set<() => void>();
const settledListeners = new Set<() => void>();
let walletKitPromise: Promise<WalletKitClient> | null = null;
let walletKit: WalletKitClient | null = null;
let listenersAttached = false;
let proposals: DappSessionProposal[] = [];
let requests: DappSessionRequest[] = [];
// Proposals whose approval or rejection is underway; same rule as requests.
const proposalsInFlight = new Set<number>();
const preparingProposals = new Map<number, WalletKitTypes.SessionProposal>();
// Requests whose approval or rejection is underway. A request is answered at
// most once, so a second resolution (double tap, back gesture during approval)
// must not execute or answer it again.
type RequestIdentity = Pick<DappSessionRequest, "topic" | "id">;
// A withdrawn request keeps its slot until the pending operation unwinds.
const requestsInFlight = new Map<string, RequestIdentity | null>();

function configuredProjectId(): string | null {
  const extra = Constants.expoConfig?.extra as
    | { walletConnectProjectId?: unknown }
    | undefined;
  const fromExtra =
    typeof extra?.walletConnectProjectId === "string"
      ? extra.walletConnectProjectId
      : undefined;
  const processEnv = (globalThis as {
    process?: { env?: Record<string, string | undefined> };
  }).process?.env;
  const fromEnv = processEnv?.EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID;
  const projectId = (fromExtra ?? fromEnv ?? "").trim();
  return projectId.length > 0 ? projectId : null;
}

function wcOrigin(topic: string): string {
  return `${WALLETCONNECT_ORIGIN_PREFIX}${topic}`;
}

function emitChange(): void {
  for (const subscriber of subscribers) {
    subscriber();
  }
}

function metadataName(metadata: WalletConnectMetadata | undefined): string {
  return metadata?.name?.trim() || metadata?.url?.trim() || "Connected dapp";
}

function summarizeSession(session: WalletConnectSession): WalletConnectSessionSummary {
  const metadata = session.peer?.metadata;
  return {
    topic: session.topic,
    name: metadataName(metadata),
    url: metadata?.url,
    icon: metadata?.icons?.[0],
    connectedAt: session.expiry ? session.expiry * 1000 - SESSION_TTL_MS : undefined
  };
}

function sessionName(topic: string): string {
  const session = walletKit?.getActiveSessions()[topic] as
    | WalletConnectSession
    | undefined;
  return metadataName(session?.peer?.metadata);
}

function firstParamObject(
  params: unknown[] | Record<string, unknown> | undefined
): Record<string, unknown> {
  if (Array.isArray(params)) {
    const [first] = params;
    return isRecord(first) ? first : {};
  }
  return isRecord(params) ? params : {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value != null && !Array.isArray(value);
}

function parseXianNumber(value: unknown): number | bigint | undefined {
  if (value == null) {
    return undefined;
  }
  if (typeof value === "bigint") {
    return value;
  }
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
    return value;
  }
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const parsed = BigInt(value);
    return parsed <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : parsed;
  }
  throw new TypeError("Xian number fields must be non-negative integers");
}

function jsonSafe(value: unknown): unknown {
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (Array.isArray(value)) {
    return value.map(jsonSafe);
  }
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, jsonSafe(entry)])
    );
  }
  return value;
}

async function activeChainIdForState(
  state: StoredWalletState,
  rpc: XianRpcClient
): Promise<string> {
  try {
    return await rpc.signingChainId();
  } catch (error) {
    if (error instanceof ChainMismatchError) {
      throw error;
    }
    const activePreset =
      state.networkPresets.find((preset) => preset.id === state.activeNetworkId) ??
      state.networkPresets[0];
    if (activePreset?.chainId) {
      return activePreset.chainId;
    }
    throw new Error("wallet chain is unavailable");
  }
}

async function updateWalletConnectOrigin(
  topic: string,
  connected: boolean
): Promise<void> {
  const origin = wcOrigin(topic);
  await updateWalletState((state) => {
    const others = state.connectedOrigins.filter((entry) => entry !== origin);
    return {
      ...state,
      connectedOrigins: connected ? [...others, origin] : others,
      trustedDappPolicies: connected
        ? state.trustedDappPolicies ?? []
        : (state.trustedDappPolicies ?? []).filter((policy) => policy.origin !== origin)
    };
  });
}

async function executionContext(expectedChainId?: string): Promise<{
  state: StoredWalletState;
  privateKey: string;
  signer: NonNullable<NonNullable<Awaited<ReturnType<typeof loadUnlockedWalletMaterial>>>["signer"]>;
  rpc: XianRpcClient;
  chainId: string;
}> {
  const material = await loadUnlockedWalletMaterial();
  if (!material) {
    throw new Error("wallet is locked");
  }
  const { state, privateKey, signer } = material;
  const missing = uncheckedAddressText(state);
  if (missing || !signer) throw new Error(missing ?? "wallet account is unavailable");
  const rpc = rpcClientForState(state);
  const chainId = await activeChainIdForState(state, rpc);
  if (expectedChainId && expectedChainId !== chainId) {
    throw new Error("wallet is connected to a different chain");
  }
  return { state, privateKey, signer, rpc, chainId };
}

/** An RPC refusal can echo the hash without establishing a submission to track. */
const wasSent = ({ submitted, finalized }: TransactionSubmission): boolean => submitted || finalized;

async function recordSubmittedTransaction(
  rpc: XianRpcClient,
  state: StoredWalletState,
  payload: Pick<XianUnsignedTransaction["payload"], "sender" | "contract" | "function" | "kwargs">,
  result: TransactionSubmission
): Promise<void> {
  if (!wasSent(result)) return;
  const executionFailed = result.receipt?.success === false;
  const localTx = makeLocalActivityTx({
    txHash: result.txHash,
    sender: payload.sender,
    contract: payload.contract,
    function: payload.function,
    kwargs: payload.kwargs,
    admission: result.admission,
    finalized: result.finalized,
    executionFailed,
    message: executionFailed && result.message === undefined ? result.receipt?.message : result.message
  });
  if (localTx) {
    // A device storage failure cannot change the completed broadcast result.
    await saveLocalActivityTx(activityNetworkKey(state), localTx).catch(() => undefined);
  }
  // The site gets its answer at once; it follows the transaction itself.
  void announceSettled(rpc, result);
}

async function announceSettled(rpc: XianRpcClient, { finalized, txHash }: TransactionSubmission): Promise<void> {
  if (!finalized) await rpc.receiptWithin(txHash, SETTLE_TIMEOUT_MS);
  for (const listener of settledListeners) listener();
}

/** Calls back whenever a transaction a site asked for is through, or has had its time. */
export function onSiteTransactionSettled(listener: () => void): () => void {
  settledListeners.add(listener);
  return () => {
    settledListeners.delete(listener);
  };
}

/** What needs a signature, which not every account can give now. */
const SIGNING_METHODS = new Set(["xian_signMessage", "xian_prepareTransaction", "xian_signTransaction", "xian_sendTransaction", "xian_sendCall"]);
const refusalListeners = new Set<(reason: string) => void>();
const announceRefusal = (reason: string) => refusalListeners.forEach((listener) => listener(reason));
/** Told when a site heard that the account can't serve it now. */
export function onSiteRefused(listener: (reason: string) => void): () => void {
  refusalListeners.add(listener);
  return () => { refusalListeners.delete(listener); };
}

/** Why the account can't do what a site asks for. A locked wallet finds out when it serves the request. */
async function signingRefusal({ method }: XianProviderRequest): Promise<string | null> {
  if (!SIGNING_METHODS.has(method)) return null;
  const reason = await reasonNotReady();
  if (reason || method !== "xian_signMessage") return reason;
  const material = await loadUnlockedWalletMaterial();
  return material && rpcClientForState(material.state).assertLegacyMessageSigning(material.state.publicKey)
    .then(() => null, (error: Error) => error.message);
}

function requireIntentChain(intent: XianTransactionIntent, chainId: string): void {
  if (intent.chainId !== undefined && intent.chainId !== chainId) {
    throw new Error("transaction intent chain does not match the active wallet chain");
  }
}

/** Request ids are unique per site only. */
const requestKey = ({ topic, id }: RequestIdentity): string => `${topic}:${id}`;

function withdrawRequests(matches: (request: RequestIdentity) => boolean): void {
  for (const [key, request] of requestsInFlight) {
    if (request && matches(request)) requestsInFlight.set(key, null);
  }
  requests = requests.filter(entry => !matches(entry));
  emitChange();
}

function expired(pending: DappSessionRequest): boolean {
  return requestsInFlight.get(requestKey(pending)) === null ||
    (pending.expiry != null && pending.expiry * 1000 <= Date.now());
}

function requireLiveRequest(pending: DappSessionRequest): void {
  if (expired(pending)) throw new Error("This request has expired. Start again from the site.");
}

class ManualReviewRequired extends Error {}

type ExecutionContext = Awaited<ReturnType<typeof executionContext>>;

async function signSiteMessage(
  pending: DappSessionRequest,
  { state, signer, rpc, chainId }: ExecutionContext
) {
  const { message } = firstParamObject(pending.request.params);
  if (typeof message !== "string") {
    throw new TypeError("xian_signMessage requires a message string");
  }
  if (isUnsafeMessageToSign(message)) {
    throw new Error("refusing to sign a transaction-like payload as a plain message");
  }
  await rpc.assertLegacyMessageSigning(state.publicKey);
  requireLiveRequest(pending);
  return signer.signMessage(
    createXianMessageSigningPayload({
      account: state.publicKey,
      chainId,
      message
    })
  );
}

async function executeXianRequest(
  pending: DappSessionRequest,
  authorization: RequestAuthorization,
  approval: SiteApproval
): Promise<unknown> {
  const { request } = pending;
  const context = await executionContext(authorization.chainId);
  requireLiveRequest(pending);
  const { state, chainId } = context;
  if (authorization.account !== state.publicKey) {
    throw new Error("WalletConnect session is approved for a different account");
  }
  switch (request.method) {
    case "xian_requestAccounts":
    case "xian_accounts":
      return [state.publicKey];

    case "xian_chainId":
      return chainId;

    case "xian_getWalletInfo":
      return {
        accounts: [state.publicKey],
        selectedAccount: state.publicKey,
        chainId,
        connected: true,
        locked: false,
        capabilities: {
          getWalletInfo: true,
          prepareTransaction: true,
          signMessage: true,
          signTransaction: true,
          sendTransaction: true,
          sendCall: true,
          switchChain: false,
          watchAsset: true
        }
      };

    case "xian_signMessage":
      return signSiteMessage(pending, context);

    case "xian_watchAsset": {
      const asset = parseWatchedAsset(firstParamObject(request.params));
      await updateWalletState((current) => ({
        ...current,
        watchedAssets: [
          ...current.watchedAssets.filter((entry) => entry.contract !== asset.contract),
          asset
        ]
      }));
      return true;
    }

    default:
      return executeTransaction(pending, context, approval);
  }
}

/** Once recorded, a redelivery returns the same hash even if the relay lost the reply. */
async function recordSitePayment(pending: DappSessionRequest, txHash: string, approval: SiteApproval): Promise<void> {
  requireLiveRequest(pending);
  await saveSentForSite(requestKey(pending), txHash, approval).catch(() => {
    if (approval === "automatic") throw new ManualReviewRequired();
  });
}

async function executeTransaction(
  pending: DappSessionRequest,
  { state, rpc, privateKey, chainId }: ExecutionContext,
  approval: SiteApproval
): Promise<unknown> {
  const { method, params } = pending.request;
  const fields = firstParamObject(params);
  const options = {
    mode: fields.mode as BroadcastMode | undefined,
    waitForTx: fields.waitForTx as boolean | undefined,
    timeoutMs: fields.timeoutMs as number | undefined,
    pollIntervalMs: fields.pollIntervalMs as number | undefined,
    onPreparedTransaction: ({ txHash }: PreparedTransaction) => recordSitePayment(pending, txHash, approval),
  };

  switch (method) {
    case "xian_prepareTransaction":
    case "xian_sendCall": {
      const intent = fields.intent as XianTransactionIntent;
      requireIntentChain(intent, chainId);
      const call = {
        contract: intent.contract,
        function: intent.function,
        kwargs: intent.kwargs,
        chainId,
        chi: parseXianNumber(intent.chi),
        chiSupplied: parseXianNumber(intent.chiSupplied),
      };
      if (method === "xian_prepareTransaction") return rpc.buildTransaction({ ...call, sender: state.publicKey });
      const result = await rpc.sendCall({ ...call, privateKey, ...options });
      await recordSubmittedTransaction(rpc, state, { ...call, sender: state.publicKey }, result);
      return result;
    }

    case "xian_signTransaction":
    case "xian_sendTransaction": {
      const unsignedTx = fields.tx as XianUnsignedTransaction;
      const { payload } = unsignedTx;
      if (payload.sender !== state.publicKey) {
        throw new Error("transaction sender does not match the active wallet");
      }
      if (payload.chain_id !== chainId) {
        throw new Error("transaction chain does not match the active wallet chain");
      }
      const signedTx = await rpc.signTransaction(privateKey, unsignedTx);
      if (method === "xian_signTransaction") return signedTx;
      const result = await rpc.sendSignedTransaction(signedTx, options);
      await recordSubmittedTransaction(rpc, state, payload, result);
      return result;
    }

    default:
      throw new Error(`unsupported WalletConnect request method: ${method}`);
  }
}

type RequestAuthorization = { account: string; chainId: string };

function authorizePendingRequest(
  client: WalletKitClient,
  pending: DappSessionRequest
): RequestAuthorization {
  const session = client.getActiveSessions()[pending.topic] as
    | WalletConnectSession
    | undefined;
  if (!session) {
    throw new Error("WalletConnect session is no longer active");
  }
  // The site has reported a failure by then, and asks again: serving both would pay twice.
  requireLiveRequest(pending);
  const authorization = authorizeXianWalletConnectRequest({
    namespaces: session.namespaces,
    caipChainId: pending.caipChainId ?? "",
    method: pending.request.method,
  });
  const { method, params } = pending.request;
  if (method === "xian_sendCall" || method === "xian_prepareTransaction") {
    const { intent } = firstParamObject(params);
    if (isRecord(intent)) assertExpectedSender(intent.expectedSender, authorization.account);
  }
  return authorization;
}

async function approvedNamespacesForProposal(
  proposal: WalletKitTypes.SessionProposal
): Promise<Record<string, WalletConnectApprovedNamespace>> {
  const state = await loadWalletState();
  if (!state) {
    throw new Error("wallet is not configured");
  }
  const missing = uncheckedAddressText(state);
  if (missing) {
    announceRefusal(missing);
    throw new Error(missing);
  }
  const rpc = rpcClientForState(state);
  const chainId = await activeChainIdForState(state, rpc);
  return buildXianApprovedNamespaces({
    proposal: proposal.params,
    chainId,
    account: state.publicKey,
  });
}

function proposalSummary(
  proposal: WalletKitTypes.SessionProposal,
  { xian }: Record<string, WalletConnectApprovedNamespace>
): DappSessionProposal {
  const metadata = proposal.params.proposer.metadata as WalletConnectMetadata;
  return {
    id: proposal.id,
    name: metadataName(metadata),
    description: metadata.description,
    url: metadata.url,
    icon: metadata.icons?.[0],
    chains: xian?.chains ?? [],
    methods: xian?.methods ?? [],
    verification: walletConnectVerification(proposal.verifyContext),
    raw: proposal
  };
}

function requestSummary(
  event: WalletKitTypes.SessionRequest,
  request: XianProviderRequest = event.params.request as XianProviderRequest
): DappSessionRequest {
  const chainId = xianChainIdFromCaip2(event.params.chainId);
  const action = parseXianDappAction(request);
  // An auto-approval rule needs a chi cap, so none is offered without one.
  const target =
    action?.contract && action.function && hasChi(action.chi) && !isTreasuryPayoutCall(action)
      ? `${action.contract}.${action.function}`
      : undefined;
  return {
    id: event.id,
    topic: event.topic,
    expiry: event.params.request.expiryTimestamp,
    origin: wcOrigin(event.topic),
    sessionName: sessionName(event.topic),
    caipChainId: event.params.chainId,
    chainId: chainId ?? undefined,
    request,
    verification: walletConnectVerification(event.verifyContext),
    chi: action ? (hasChi(action.chi) ? String(action.chi) : null) : undefined,
    trustSuggestion: target
      ? {
          label: `Auto-approve this exact ${target}`,
          description:
            "For the next 30 days, this dapp can repeat matching requests with the same arguments on this account and network.",
          broadLabel: `Auto-approve any ${target}`,
          broadDescription:
            "For the next 30 days, this dapp can send matching requests even if recipients, amounts, routes, or other arguments change.",
          broadWarning:
            "Broad auto-approval can move funds or execute contract logic without another prompt. Use it only for dapps you fully trust.",
          exactScope: "exact",
          broadScope: "any"
        }
      : undefined
  };
}

function hasChi(chi: unknown): boolean {
  return chi != null && chi !== "";
}

function siteChiSendCall(request: XianProviderRequest): Record<string, unknown> | null {
  const params = firstParamObject(request.params);
  const intent = isRecord(params.intent) ? params.intent : null;
  return request.method === "xian_sendCall" && intent != null && (hasChi(intent.chi) || hasChi(intent.chiSupplied))
    ? intent
    : null;
}

/** The simulation and chi rate for a site-chosen chi; nothing when it cannot be simulated. */
async function siteChiEstimate(
  intent: Record<string, unknown>
): Promise<Pick<DappSessionRequest, "chiEstimate" | "chiRate">> {
  try {
    const state = await loadWalletState();
    if (!state || typeof intent.contract !== "string" || typeof intent.function !== "string") {
      return {};
    }
    const rpc = rpcClientForState(state);
    const chiEstimate = await rpc.estimateChi({
      sender: state.publicKey,
      contract: intent.contract,
      function: intent.function,
      kwargs: isRecord(intent.kwargs) ? intent.kwargs : {},
    });
    const chiRate = await rpc.getChiRate().catch(() => null);
    return { chiEstimate, chiRate };
  } catch {
    return {};
  }
}

const treasuryPayout = (request: XianProviderRequest) =>
  describeTreasuryPayout(parseXianDappAction(request), async (contract, variable, keys) =>
    rpcClientForState((await loadWalletState())!).getState(contract, variable, keys));

function chiLessSendCall(
  request: XianProviderRequest
): { params: Record<string, unknown>; intent: Record<string, unknown> } | null {
  const params = firstParamObject(request.params);
  const intent = isRecord(params.intent) ? params.intent : null;
  const needsChi =
    request.method === "xian_sendCall" &&
    intent != null &&
    !hasChi(intent.chi) &&
    !hasChi(intent.chiSupplied);
  return needsChi ? { params, intent } : null;
}

/**
 * The chi to supply for a send-call's simulated cost, or null when it cannot
 * be estimated. A call whose simulation fails is refused (SimulationFailedError):
 * sending it would execute, fail and pay its chi.
 */
async function estimateIntentChi(intent: Record<string, unknown>): Promise<number | null> {
  try {
    const state = await loadWalletState();
    if (!state || typeof intent.contract !== "string" || typeof intent.function !== "string") {
      return null;
    }
    const { estimated, supply } = await rpcClientForState(state).estimateChi({
      sender: state.publicKey,
      contract: intent.contract,
      function: intent.function,
      kwargs: isRecord(intent.kwargs) ? intent.kwargs : {},
    });
    return Number.isSafeInteger(estimated) && estimated > 0 ? supply : null;
  } catch (error) {
    if (error instanceof SimulationFailedError) {
      throw error;
    }
    return null;
  }
}

// Fill in the chi a send-call will use so the user reviews (and signs) it.
async function requestWithEstimatedChi(
  request: XianProviderRequest
): Promise<XianProviderRequest> {
  const call = chiLessSendCall(request);
  const chi = call ? await estimateIntentChi(call.intent) : null;
  if (!call || chi == null) {
    return request;
  }
  const nextParams = { ...call.params, intent: { ...call.intent, chi } };
  return {
    ...request,
    params: Array.isArray(request.params)
      ? [nextParams, ...request.params.slice(1)]
      : nextParams,
  };
}

async function respondWithResult(
  client: WalletKitClient,
  pending: DappSessionRequest,
  result: unknown
): Promise<void> {
  await client.respondSessionRequest({
    topic: pending.topic,
    response: formatJsonRpcResult(pending.id, jsonSafe(result))
  });
}

async function respondWithError(
  client: WalletKitClient,
  pending: DappSessionRequest,
  error: unknown
): Promise<void> {
  if (requestsInFlight.get(requestKey(pending)) === null) return;
  await client.respondSessionRequest({
    topic: pending.topic,
    response: formatJsonRpcError(
      pending.id,
      error instanceof Error ? error.message : String(error)
    )
  });
}

function createPolicyForRequest(
  pending: DappSessionRequest,
  argumentScope: XianDappPolicyArgumentScope,
  { account, chainId }: RequestAuthorization
): XianDappPolicy | null {
  if (!hasChi(parseXianDappAction(pending.request)?.chi)) return null;
  return createXianDappPolicyForRequest({
    id: globalThis.crypto.randomUUID(),
    origin: pending.origin,
    account,
    chainId,
    request: pending.request,
    now: Date.now(),
    expiresAt: Date.now() + TRUSTED_DAPP_POLICY_TTL_MS,
    argumentScope
  });
}

/**
 * Does what the site asks, answers it and then runs `afterwards`. Resolves to the hash of the transaction
 * this sent, if any. Once one is sent, no later problem counts as a failure: it would be sent again.
 */
async function serveRequest(
  client: WalletKitClient,
  pending: DappSessionRequest,
  approval: SiteApproval,
  afterwards: (authorization: RequestAuthorization) => Promise<void>
): Promise<string | undefined> {
  try {
    const authorization = authorizePendingRequest(client, pending);
    const result = await executeXianRequest(pending, authorization, approval);
    const sent = sentTransaction(pending.request, result);
    if (!SENDING_METHODS.has(pending.request.method)) requireLiveRequest(pending);
    await respondWithResult(client, pending, result).catch(error => {
      if (!sent) throw error;
    });
    await afterwards(authorization).catch(() => undefined); // A failed rule means asking again.
    return sent;
  } catch (error) {
    if (error instanceof ManualReviewRequired) throw error;
    await respondWithError(client, pending, error);
    throw error;
  }
}

async function tryAutoApproveRequest(
  client: WalletKitClient,
  pending: DappSessionRequest,
  journalAvailable: boolean
): Promise<boolean> {
  try {
    authorizePendingRequest(client, pending);
  } catch (error) {
    await respondWithError(client, pending, error);
    return true;
  }
  if (!journalAvailable) return false;
  const material = await loadUnlockedWalletMaterial();
  if (!material) {
    return false;
  }
  const { state } = material;
  const chainId = await activeChainIdForState(state, rpcClientForState(state)).catch(() => null);
  if (!chainId) {
    return false;
  }
  const match = findMatchingXianDappPolicy(
    // Rules without a chi cap predate the cap requirement and are not honoured.
    (state.trustedDappPolicies ?? []).filter((policy) => policy.maxChi != null),
    {
      origin: pending.origin,
      account: state.publicKey,
      chainId,
      now: Date.now()
    },
    pending.request
  );
  if (!match.matched || !match.policy) {
    return false;
  }

  const { id } = match.policy;
  try {
    await serveRequest(client, pending, "automatic", () => touchTrustedDappPolicy(id));
    return true;
  } catch (error) {
    // All other failures have already been answered. A journal failure precedes broadcast.
    return !(error instanceof ManualReviewRequired);
  }
}

/** WalletConnect can redeliver an unanswered request while it is being prepared. */
async function receiveRequest(client: WalletKitClient, event: WalletKitTypes.SessionRequest): Promise<void> {
  const key = requestKey(event);
  if (requestsInFlight.has(key) || requests.some(entry => requestKey(entry) === key)) return;
  requestsInFlight.set(key, event);
  try {
    await prepareRequest(client, event);
  } finally {
    requestsInFlight.delete(key);
  }
}

function watchesNativeCoin({ method, params }: XianProviderRequest): boolean {
  return method === "xian_watchAsset" && parseWatchedAsset(firstParamObject(params)).contract === "currency";
}

async function prepareRequest(client: WalletKitClient, event: WalletKitTypes.SessionRequest): Promise<void> {
  let pending = requestSummary(event);
  const txHash = await loadSentForSite(requestKey(pending)).catch(() => null);
  if (txHash) {
    await respondWithResult(client, pending, { submitted: true, admission: "unknown", finalized: false, txHash });
    return;
  }
  try {
    authorizePendingRequest(client, pending);
    if (watchesNativeCoin(pending.request)) {
      // The native coin is in every wallet, and no site may rename it.
      await respondWithResult(client, pending, true);
      return;
    }
    const reason = await signingRefusal(pending.request);
    if (reason) {
      announceRefusal(reason);
      throw new Error(reason);
    }
  } catch (error) {
    await respondWithError(client, pending, error);
    emitChange();
    return;
  }
  const siteChi = siteChiSendCall(pending.request);
  try {
    pending = requestSummary(event, await requestWithEstimatedChi(pending.request));
    if (siteChi) {
      pending = { ...pending, ...(await siteChiEstimate(siteChi)) };
    }
  } catch (error) {
    await respondWithError(client, pending, error);
    emitChange();
    return;
  }
  if (await tryAutoApproveRequest(client, pending, txHash !== null)) {
    emitChange();
    return;
  }
  pending = { ...pending, payout: await treasuryPayout(pending.request) };
  if (expired(pending)) return;
  requests = [...requests, pending];
  emitChange();
}

async function receiveProposal(client: WalletKitClient, proposal: WalletKitTypes.SessionProposal): Promise<void> {
  const { id } = proposal;
  preparingProposals.set(id, proposal);
  const current = () => preparingProposals.get(id) === proposal;
  try {
    const granted = await approvedNamespacesForProposal(proposal);
    if (!current()) return;
    proposals = [...proposals.filter(entry => entry.id !== id), proposalSummary(proposal, granted)];
  } catch (error) {
    if (!current()) return;
    const reason = error instanceof WalletConnectScopeError
      ? getSdkError(error.reason)
      : getSdkError("UNSUPPORTED_NAMESPACE_KEY");
    await client.rejectSession({ id, reason });
    if (!current()) return;
    proposals = proposals.filter(entry => entry.id !== id);
  } finally {
    if (current()) preparingProposals.delete(id);
  }
  emitChange();
}

function attachListeners(client: WalletKitClient): void {
  if (listenersAttached) {
    return;
  }
  listenersAttached = true;

  client.on("session_proposal", (proposal) => {
    void receiveProposal(client, proposal);
  });

  client.on("session_request", (event) => {
    void receiveRequest(client, event);
  });

  client.on("proposal_expire", ({ id }) => {
    preparingProposals.delete(id);
    proposals = proposals.filter((entry) => entry.id !== id);
    emitChange();
  });

  client.on("session_request_expire", ({ id }) => {
    withdrawRequests(entry => entry.id === id);
  });

  client.on("session_delete", ({ topic }) => {
    withdrawRequests(entry => entry.topic === topic);
    void updateWalletConnectOrigin(topic, false).then(emitChange, () => undefined);
  });
}

export function subscribeWalletConnect(listener: () => void): () => void {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}

export async function initializeWalletConnect(): Promise<void> {
  if (walletKitPromise) {
    await walletKitPromise;
    return;
  }

  const projectId = configuredProjectId();
  if (!projectId) {
    return;
  }

  walletKitPromise = (async () => {
    const core = new Core({ projectId, telemetryEnabled: false });
    const client = await WalletKit.init({
      core,
      metadata: {
        name: "Xian Wallet",
        description: walletDescription,
        url: "https://xian.technology",
        icons: [],
        redirect: {
          native: WALLETCONNECT_NATIVE_REDIRECT
        }
      }
    });
    walletKit = client;
    attachListeners(client);
    void endSessionsWithoutWallet(client).catch(() => undefined);
    emitChange();
    return client;
  })().catch((error) => {
    // Let a later pairing attempt retry after a transient startup failure.
    walletKitPromise = null;
    throw error;
  });

  await walletKitPromise;
}

export function getWalletConnectState(): WalletConnectRuntimeState {
  const sessions = walletKit
    ? Object.values(walletKit.getActiveSessions() as Record<string, WalletConnectSession>)
        .map(summarizeSession)
        .sort((left, right) => left.name.localeCompare(right.name))
    : [];

  return {
    configured: configuredProjectId() != null,
    sessions,
    proposals,
    requests
  };
}

export async function pairWalletConnectUri(uri: string): Promise<void> {
  const trimmed = uri.trim();
  if (!trimmed) {
    throw new Error("WalletConnect URI is required");
  }
  await initializeWalletConnect();
  if (!walletKit) {
    throw new Error("WalletConnect project id is not configured");
  }
  await walletKit.pair({ uri: trimmed });
}

function tryDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function extractWalletConnectUri(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  if (trimmed.startsWith("wc:")) return trimmed;
  const decoded = tryDecode(trimmed);
  if (decoded.startsWith("wc:")) {
    return decoded;
  }

  try {
    const url = new URL(trimmed);
    const candidates = [
      url.searchParams.get("uri"),
      url.searchParams.get("wc"),
      url.searchParams.get("walletconnect"),
      url.searchParams.get("walletConnectUri"),
      url.searchParams.get("wc_uri")
    ];
    for (const candidate of candidates) {
      if (!candidate) {
        continue;
      }
      const extracted = extractWalletConnectUri(candidate);
      if (extracted) {
        return extracted;
      }
    }
  } catch {
    // Continue with the raw-string fallback below.
  }

  const match = decoded.match(/wc:[^\s"'<>]+/);
  return match?.[0] ?? null;
}

export async function handleWalletConnectLink(url: string): Promise<boolean> {
  const uri = extractWalletConnectUri(url);
  if (!uri) {
    return false;
  }
  await pairWalletConnectUri(uri);
  return true;
}

/** The last link with a connection that no unlocked wallet has opened yet. */
let waitingLink: string | null = null;
let openLink: ((url: string) => void) | null = null;

/** Notices links from apps for as long as the wallet runs, also while it is locked. */
export function watchWalletConnectLinks(): () => void {
  const arrived = (url: string) => {
    if (openLink) openLink(url);
    else if (extractWalletConnectUri(url)) waitingLink = url;
  };
  return watchAppLinks(arrived);
}

/** Opens links, the waiting one first, until the returned function is called. */
export function openWalletConnectLinks(onError: (error: unknown) => void): () => void {
  openLink = (url) => void handleWalletConnectLink(url).catch(onError);
  if (waitingLink) openLink(waitingLink);
  waitingLink = null;
  return () => {
    openLink = null;
  };
}

function claimPendingProposal(id: number): DappSessionProposal {
  const pending = proposals.find((entry) => entry.id === id);
  if (!pending) {
    throw new Error("WalletConnect proposal not found");
  }
  if (proposalsInFlight.has(id)) {
    throw new Error("WalletConnect proposal is already being processed");
  }
  proposalsInFlight.add(id);
  return pending;
}

function removeAnsweredProposal(id: number): void {
  proposals = proposals.filter((entry) => entry.id !== id);
  emitChange();
}

/** Connects the app, then ends the sessions this one replaces. */
export async function approveWalletConnectProposal(id: number, replacedTopics: string[] = []): Promise<void> {
  await initializeWalletConnect();
  if (!walletKit) {
    throw new Error("WalletConnect project id is not configured");
  }
  const pending = claimPendingProposal(id);
  try {
    const approvedNamespaces = await approvedNamespacesForProposal(pending.raw);
    if (!proposals.includes(pending)) throw new Error("This connection proposal has expired.");
    if (approvedNamespaces.xian?.chains?.join() !== pending.chains.join()) {
      throw new Error("The network changed. Reject this connection and connect again.");
    }
    const session = await walletKit.approveSession({
      id,
      namespaces: approvedNamespaces
    });
    await updateWalletConnectOrigin(session.topic, true);
    removeAnsweredProposal(id);
    // The app is connected, also when an old session cannot be told.
    await Promise.allSettled(replacedTopics.map(disconnectWalletConnectSession));
  } finally {
    proposalsInFlight.delete(id);
  }
}

export async function rejectWalletConnectProposal(id: number): Promise<void> {
  await initializeWalletConnect();
  if (!walletKit) {
    return;
  }
  try {
    claimPendingProposal(id);
  } catch {
    // Unknown proposals need no answer; in-flight ones are answered by their owner.
    return;
  }
  try {
    await walletKit.rejectSession({
      id,
      reason: getSdkError("USER_REJECTED")
    });
    removeAnsweredProposal(id);
  } finally {
    proposalsInFlight.delete(id);
  }
}

function claimPendingRequest(pending: DappSessionRequest): void {
  if (!requests.includes(pending)) {
    throw new Error("WalletConnect request not found");
  }
  const key = requestKey(pending);
  if (requestsInFlight.has(key)) {
    throw new Error("WalletConnect request is already being processed");
  }
  requestsInFlight.set(key, pending);
}

function finishPendingRequest(pending: DappSessionRequest): void {
  requestsInFlight.delete(requestKey(pending));
  requests = requests.filter((entry) => entry !== pending);
  emitChange();
}

async function trustApprovedRequest(
  pending: DappSessionRequest,
  trust: XianDappPolicyArgumentScope | undefined,
  authorization: RequestAuthorization
): Promise<void> {
  const policy = trust ? createPolicyForRequest(pending, trust, authorization) : null;
  if (policy) {
    await upsertTrustedDappPolicy(policy);
  }
}

const SENDING_METHODS = new Set(["xian_sendCall", "xian_sendTransaction"]);

/** The hash of the transaction that answered a request, if one was sent. */
function sentTransaction({ method }: DappSessionRequest["request"], result: unknown): string | undefined {
  if (!SENDING_METHODS.has(method)) return undefined;
  const submission = result as TransactionSubmission;
  return wasSent(submission) ? submission.txHash : undefined;
}

/** Does what the site asks and answers it. Resolves to the hash of the transaction this sent, if any. */
export async function approveWalletConnectRequest(
  pending: DappSessionRequest,
  options?: { trust?: XianDappPolicyArgumentScope }
): Promise<string | undefined> {
  await initializeWalletConnect();
  if (!walletKit) {
    throw new Error("WalletConnect project id is not configured");
  }
  claimPendingRequest(pending);
  try {
    return await serveRequest(walletKit, pending, "manual", authorization =>
      trustApprovedRequest(pending, options?.trust, authorization));
  } finally {
    finishPendingRequest(pending);
  }
}

export async function rejectWalletConnectRequest(pending: DappSessionRequest): Promise<void> {
  await initializeWalletConnect();
  if (!walletKit) {
    return;
  }
  try {
    claimPendingRequest(pending);
  } catch {
    // Unknown requests need no answer; in-flight ones are answered by their owner.
    return;
  }
  try {
    await walletKit.respondSessionRequest({
      topic: pending.topic,
      response: formatJsonRpcError(pending.id, USER_REJECTED)
    });
  } finally {
    finishPendingRequest(pending);
  }
}

/** A session belongs to the wallet that approved it: without that wallet nobody can answer it. */
async function endSessionsWithoutWallet(client: WalletKitClient): Promise<void> {
  const topics = Object.keys(client.getActiveSessions());
  const known = new Set((await loadWalletState())?.connectedOrigins);
  await Promise.allSettled(
    topics.filter((topic) => !known.has(wcOrigin(topic))).map(disconnectWalletConnectSession)
  );
}

/** Ends the sessions of a wallet that was removed or replaced. */
export async function endOrphanedSessions(): Promise<void> {
  await initializeWalletConnect();
  if (walletKit) await endSessionsWithoutWallet(walletKit);
}

export async function disconnectWalletConnectSession(topic: string): Promise<void> {
  await initializeWalletConnect();
  if (!walletKit) {
    return;
  }
  await walletKit.disconnectSession({
    topic,
    reason: getSdkError("USER_DISCONNECTED")
  });
  withdrawRequests(entry => entry.topic === topic);
  await updateWalletConnectOrigin(topic, false);
  emitChange();
}
