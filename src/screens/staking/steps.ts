import type { XianFeePolicy } from "@xian-tech/client";
import { STAKING_TEXT, type StakeAmountAction, type StakingAction } from "@xian-tech/client";
import type { ChiEstimate } from "../../lib/rpc-client";

/** Where the user is on the staking screen. */
export type StakingStep =
  | { at: "list" }
  | { at: "choose" }
  | { at: "validator"; account: string; from: StakingStep }
  | { at: "amount"; kind: StakeAmountAction["kind"]; account: string; from: StakingStep }
  /** The first of the two transactions of staking. */
  | { at: "allow"; action: StakeAmountAction; from: StakingStep }
  | { at: "review"; action: StakingAction; from: StakingStep; estimate: ChiEstimate; feePolicy: XianFeePolicy };

export type At<Place extends StakingStep["at"]> = Extract<StakingStep, { at: Place }>;

export function stepBefore(step: StakingStep): StakingStep {
  return "from" in step ? step.from : { at: "list" };
}

export function titleOf(step: StakingStep): string {
  if (step.at === "amount") return STAKING_TEXT[step.kind].title;
  return { list: "Staking", choose: "Choose a validator", validator: "Validator", allow: "Stake", review: "Review" }[step.at];
}
