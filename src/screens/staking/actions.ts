import {
  STAKING_TEXT, chooseStakeAmount, isStakeAllowed, requireStakingRoom, stakeAmountText, stakingActionCall, stakingCalls, stakingRefusal,
  type StakingAction, type StakingFunds
} from "@xian-tech/client";
import { nativeSpendShortfall } from "../../lib/native-fee";
import type { ChiEstimate, SendOutcome } from "../../lib/rpc-client";
import { sendCall, type SendingPage } from "../../lib/send-call";
import type { useStaking } from "../../lib/use-staking";
import type { useTask } from "../../lib/use-task";
import type { At, StakingStep } from "./steps";

/** What the actions of the staking screen work with. */
export interface StakingFlow extends SendingPage {
  account: string;
  /** In XIAN; null while it is unknown. */
  balance: string | null;
  staking: ReturnType<typeof useStaking>;
  run: ReturnType<typeof useTask>["run"];
  /** Where the user is now: an answer that arrives after they went elsewhere is dropped. */
  at: { readonly current: StakingStep };
  go: (step: StakingStep) => void;
  /** Covers the screen while a transaction is on its way. */
  setSending: (label: string | null) => void;
}

const ALLOW_LABELS = { sent: "Permission sent.", finalized: "Permission given.", accepted: "Permission given.", failed: "The permission was not given." };

export function fundsOf({ balance, staking: { feePolicy, overview } }: StakingFlow): StakingFunds {
  return { balance, feePolicy, chiRate: feePolicy?.txFeeMode === "paid_metered" ? feePolicy.chiRate : null, overview };
}

/** Goes on with a typed amount if it is possible, or with everything there is to take out. */
export function enter(flow: StakingFlow, step: At<"amount">, typed: string | null) {
  return flow.run(async () => {
    const action = chooseStakeAmount(fundsOf(flow), step.kind, step.account, typed);
    const { overview } = flow.staking;
    if (action.kind === "takeOut" || (overview && isStakeAllowed(overview, action.amount))) await review(flow, action, step);
    else flow.go({ at: "allow", action, from: step });
  });
}

/** Lets the contract take exactly the amount that is shown, then goes on to the review. */
export function allow(flow: StakingFlow, step: At<"allow">) {
  const { staking, at, setSending } = flow;
  const { action, from } = step;
  const isAllowed = async () => {
    const overview = await staking.reload();
    return overview !== null && isStakeAllowed(overview, action.amount);
  };
  return flow.run(async () => {
    // An earlier permission may have arrived without its answer: then it is not paid twice.
    let allowed = await isAllowed();
    if (at.current !== step) return;
    if (!allowed) {
      flow.review.confirm(flow.review.capture());
      setSending(`Allowing ${stakeAmountText(action.amount)} XIAN…`);
      await sendCall(flow, stakingCalls.approve(action.amount), ALLOW_LABELS, { explain: stakingRefusal });
      allowed = await isAllowed().finally(() => { if (at.current === step) setSending(null); });
    }
    if (allowed && at.current === step) await review(flow, action, from);
  });
}

export function openReview(flow: StakingFlow, action: StakingAction) {
  return flow.run(() => review(flow, action, flow.at.current));
}

/** Estimates the action and shows it with its fee. */
async function review(flow: StakingFlow, action: StakingAction, from: StakingStep): Promise<void> {
  const { wallet: { rpc }, at, go } = flow;
  const start = at.current;
  const context = flow.review.capture();
  const estimate = await estimated(flow, action);
  const feePolicy = estimate.feePolicy ?? await rpc.getFeePolicy();
  if (at.current !== start) return;
  requireBalance({ ...fundsOf(flow), feePolicy, chiRate: feePolicy.txFeeMode === "paid_metered" ? feePolicy.chiRate : null }, action, estimate.supply);
  if (flow.review.confirm(context)) go({ at: "review", action, from, estimate, feePolicy });
}

async function estimated({ wallet: { rpc }, account, staking }: StakingFlow, action: StakingAction): Promise<ChiEstimate> {
  try {
    return await rpc.estimateChi({ sender: account, ...stakingActionCall(action) });
  } catch (error) {
    const refusal = error instanceof Error ? stakingRefusal(error.message) : null;
    if (!refusal) throw error;
    // What the page shows was not true anymore.
    await staking.reload();
    throw new Error(refusal);
  }
}

/** Refuses an action whose fee the balance does not cover. */
function requireBalance(funds: StakingFunds, action: StakingAction, chi: number): void {
  if (action.kind === "stake") {
    requireStakingRoom(funds, action, chi);
    return;
  }
  const shortfall = nativeSpendShortfall({ balance: funds.balance, amount: "0", chi, feePolicy: funds.feePolicy });
  if (shortfall) throw new Error(`Your balance does not cover the network fee of ${shortfall.fee} XIAN.`);
}

/** Sends what was reviewed. It may arrive whatever the answer: the page shows what the network has, never this review again. */
export async function send(flow: StakingFlow, step: At<"review">): Promise<SendOutcome> {
  const { staking, at, go, setSending } = flow;
  const text = STAKING_TEXT[step.action.kind];
  setSending(`${text.sending}…`);
  const result = await sendCall(
    flow, stakingActionCall(step.action), { finalized: text.done, accepted: text.done, failed: text.failed }, { estimate: step.estimate, explain: stakingRefusal }
  );
  await staking.reload().catch(() => undefined);
  if (at.current === step) {
    go({ at: "list" });
    setSending(null);
  }
  return result;
}
