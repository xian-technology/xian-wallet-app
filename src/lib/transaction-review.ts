import { useEffect, useRef, useState } from "react";
import type { SendOutcome } from "./rpc-client";
import { transactionFailed } from "./transaction-notifications";
import { loadUnlockedWalletMaterial } from "./wallet-controller";

interface ReviewWalletState {
  publicKey?: string;
  rpcUrl?: string;
  activeNetworkId?: string;
  unlocked?: boolean;
  networkPresets?: ReadonlyArray<{ id: string; chainId?: string }>;
}

function contextKey(state: ReviewWalletState): string {
  const preset = state.networkPresets?.find((entry) => entry.id === state.activeNetworkId);
  return JSON.stringify([state.publicKey, state.rpcUrl, state.activeNetworkId, preset?.chainId]);
}

function requireContext(matches: boolean): void {
  if (!matches) {
    throw new Error("Wallet account or network changed. Review the transaction again.");
  }
}

interface Review {
  key: string;
  sending: boolean;
}

/** A slow fee estimate must still belong to this exact review when we sign. */
function signingRequest(
  key: string, sender: string | undefined,
  current: { current: string }, reviewed: { current: Review | null }
) {
  const approval = reviewed.current;
  requireContext(approval?.key === key);
  const check = () => requireContext(approval === reviewed.current && key === current.current);
  if (!sender) throw new Error("No account selected.");
  return {
    sender,
    loadMaterial: async () => {
      check();
      const material = await loadUnlockedWalletMaterial();
      if (!material) throw new Error("Wallet is locked");
      requireContext(key === contextKey(material.state));
      check();
      return material;
    }
  };
}

async function submitReview(
  reviewed: { current: Review | null },
  send: () => Promise<SendOutcome | undefined>,
  setPending: (pending: boolean) => void,
) {
  const review = reviewed.current;
  if (!review || review.sending) return;
  review.sending = true;
  const result = await send();
  // An unresolved send may commit before another press. The SDK can
  // then assign a fresh nonce, so never reuse that review.
  if (!result || transactionFailed(result)) review.sending = false;
  else if (!result.finalized && review === reviewed.current) setPending(true);
}

/** A review and its eventual signing key must belong to the same wallet context. */
export function useTransactionReview(state: ReviewWalletState, reset: () => void) {
  const key = contextKey(state);
  const current = useRef(key);
  const estimating = useRef<symbol | null>(null);
  const reviewed = useRef<Review | null>(null);
  const [pending, setPending] = useState(false);
  const resetReview = useRef(reset);
  current.current = key;
  resetReview.current = reset;
  useEffect(() => {
    reviewed.current = null;
    setPending(false);
    resetReview.current();
    return () => {
      estimating.current = null;
      reviewed.current = null;
    };
  }, [key, state.unlocked]);
  const signing = () => signingRequest(key, state.publicKey, current, reviewed);
  return {
    // Returning to the same account and network cannot revive an earlier request.
    capture: () => {
      const request = Symbol();
      if (key === current.current) estimating.current = request;
      return request;
    },
    confirm: (request: symbol) => {
      if (request !== estimating.current || key !== current.current) return false;
      estimating.current = null;
      reviewed.current = { key, sending: false };
      setPending(false);
      return true;
    },
    pending,
    submit: (send: () => Promise<SendOutcome | undefined>) =>
      submitReview(reviewed, send, setPending),
    signing,
    loadMaterial: () => signing().loadMaterial()
  };
}
