import { executionFee, feeReservation, type XianFeePolicy } from "@xian-tech/client";
import { formatBalance, formatNumber } from "./format";

/**
 * What a chi limit costs beyond what the call needs. Since execution revision
 * 14 a paid transaction pays the chi it uses plus half of the chi it supplies
 * but leaves unused (rounded down, burned).
 */

/** Extra chi not worth a warning: half of the 10-chi margin a DEX adds to a swap. */
const ACCEPTED_EXTRA_CHI = 5;

export type UnusedChiSeverity = "none" | "caution" | "high";

export interface UnusedChiCost {
  supplied: number;
  estimated: number;
  /** Supplied chi the call leaves unused. */
  unused: number;
  /** What the unused chi costs: half of it, rounded down. */
  extraChi: number;
  /** none: at most ACCEPTED_EXTRA_CHI or half the margin; high: the extra at least doubles the fee. */
  severity: UnusedChiSeverity;
}

function isChiCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function unusedChiCost(input: {
  supplied: number;
  estimated: number;
  /** The margin the wallet itself would add for this call. */
  margin?: number;
}): UnusedChiCost | null {
  const { supplied, estimated, margin = 0 } = input;
  if (!isChiCount(supplied) || !isChiCount(estimated)) {
    return null;
  }
  const unused = Math.max(supplied - estimated, 0);
  const extraChi = Math.floor(unused / 2);
  const accepted = Math.max(ACCEPTED_EXTRA_CHI, Math.floor(margin / 2));
  const severity = extraChi <= accepted ? "none" : extraChi >= estimated ? "high" : "caution";
  return { supplied, estimated, unused, extraChi, severity };
}

/** The SDK checks both the simulation's execution fee and its network cap. */
export function formatChiWithXian(value: number | bigint | null, policy: XianFeePolicy | null): string {
  if (value == null) return "Not provided";
  const formatted = formatNumber(value);
  if (!policy || value > policy.maxTxChi) return formatted;
  return `${formatted} (~${formatBalance(executionFee(value, policy), "exact")} XIAN)`;
}

export function formatFee(chi: number | bigint | null, policy: XianFeePolicy | null, budget = false): string {
  if (chi == null) return "Not provided";
  const amount = `${formatNumber(chi)} chi`;
  if (!policy) return `Fee unavailable (${amount})`;
  const cost = budget ? feeReservation(chi, policy) : executionFee(chi, policy);
  return `${formatBalance(cost, "exact")} XIAN (${amount})`;
}

/** Private payments have a separate, paid-only approval with a verified chi cap. */
export function formatPrivateFee(chi: number, rate: string | number | null): string {
  return formatFee(chi, rate ? { txFeeMode: "paid_metered", chiRate: BigInt(rate), maxTxChi: chi } : null, true);
}

/** The sentence that tells the user what the unused chi costs, or null when nothing does. */
export function unusedChiWarning(cost: UnusedChiCost, policy: XianFeePolicy | null): string | null {
  if (cost.severity === "none" || policy?.txFeeMode !== "paid_metered") {
    return null;
  }
  const extra = formatChiWithXian(cost.extraChi, policy);
  const needed = `${formatNumber(cost.estimated)} chi`;
  if (cost.severity === "high") {
    const multiple = formatNumber(Math.round(cost.supplied / cost.estimated));
    return `This chi limit is ${multiple}x what the call needs (${needed}). Half of unused chi is charged: about ${extra} extra.`;
  }
  return `This chi limit leaves ${formatNumber(cost.unused)} chi unused. Half of unused chi is charged: about ${extra} more than the call needs (${needed}).`;
}
