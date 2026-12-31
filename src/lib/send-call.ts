import { errorTap, successTap } from "./haptics";
import { chiToSupply, type ChiEstimate, type SendOutcome } from "./rpc-client";
import { scheduleTransactionStatusToast, showTransactionSentToast, transactionFailed, transactionSucceeded } from "./transaction-notifications";
import type { useTransactionReview } from "./transaction-review";
import type { WalletContextValue } from "./wallet-context";

export interface PageCall {
  contract: string;
  function: string;
  kwargs: Record<string, unknown>;
}

/** What a page with steps sends with. */
export interface SendingPage {
  wallet: Pick<WalletContextValue, "rpc" | "refreshBalances" | "showToast" | "notifyActivityChanged">;
  dashboardUrl: string | undefined;
  review: ReturnType<typeof useTransactionReview>;
}

export interface SendLabels {
  sent?: string;
  finalized?: string;
  accepted?: string;
  failed?: string;
}

interface SendOptions {
  /** Of the review; without it the call is estimated now. */
  estimate?: ChiEstimate;
  /** What a refusal of the contract means for the user, or null to show it as it is. */
  explain?: (message: string) => string | null;
}

/** Sends a call and says in toasts how it went. */
export async function sendCall(page: SendingPage, call: PageCall, labels: SendLabels, { estimate, explain }: SendOptions = {}): Promise<SendOutcome> {
  const { wallet: { showToast, refreshBalances }, dashboardUrl } = page;
  const outcome = await attempt(page, call, estimate);
  const result = { ...outcome, message: (outcome.message && explain?.(outcome.message)) ?? outcome.message };
  const sentShown = showTransactionSentToast(showToast, dashboardUrl, result, labels);
  scheduleTransactionStatusToast(showToast, dashboardUrl, result, sentShown ? 1600 : 0, labels);
  if (transactionSucceeded(result)) successTap();
  else if (transactionFailed(result)) errorTap();
  void refreshBalances();
  return result;
}

/** A failure before the transaction left the device is an outcome too. */
async function attempt({ wallet: { rpc, notifyActivityChanged }, review }: SendingPage, call: PageCall, estimate?: ChiEstimate): Promise<SendOutcome> {
  try {
    const { sender, loadMaterial } = review.signing();
    const chi = chiToSupply(estimate ?? await rpc.estimateChi({ sender, ...call }));
    const material = await loadMaterial();
    const result = await rpc.sendTransaction({ privateKey: material.privateKey, ...call, chi });
    if (result.txHash && (result.finalized || !transactionFailed(result))) notifyActivityChanged({ ...result, ...call, sender });
    return result;
  } catch (error) {
    return { submitted: false, admission: "unknown", finalized: false, message: error instanceof Error ? error.message : "Not sent." };
  }
}
