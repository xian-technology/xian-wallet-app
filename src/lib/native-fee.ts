import { feeReservation, type XianFeePolicy } from "@xian-tech/client";
import { fixedText, fixedUnits } from "@xian-tech/dex";

// Execution reserves a transaction's fee (chi_supplied / chi rate XIAN) from
// the sender's XIAN balance before it runs, and the call spends from what is
// left. The node's simulation sets aside the fee of its own estimate, which is
// a little less than the chi a wallet supplies: a XIAN spend that only fits
// without the fee fails there, or passes and then fails on chain.

/** The native token's contract: its balance pays every fee. */
export const NATIVE_TOKEN_CONTRACT = "currency";

/** The suggested maximum is floored to 8 decimals, as balances are shown. */
const SUGGESTED_STEP = 10n ** 22n;

export interface NativeSpendShortfall {
  /** The fee of the estimated chi, in XIAN. */
  fee: string;
  /** The most the call can spend, in XIAN ("0" when the fee does not fit). */
  max: string;
}

export interface NativeSpendInput {
  balance: string | null | undefined;
  amount: string;
  chi: number;
  feePolicy: XianFeePolicy | null | undefined;
}

function unitsOf(value: string | null | undefined): bigint | null {
  try {
    return value == null ? null : fixedUnits(value);
  } catch {
    return null;
  }
}

/** Reserve the entire supplied budget before spending. A longer amount
 * can cost one more chi, but no transaction can supply more than the cap. */
export function nativeSpendShortfall(input: NativeSpendInput): NativeSpendShortfall | null {
  const { feePolicy, chi } = input;
  const balance = unitsOf(input.balance);
  const amount = unitsOf(input.amount);
  if (!feePolicy || balance == null || amount == null || !Number.isSafeInteger(chi) || chi < 0) return null;
  const fee = feeReservation(chi, feePolicy);
  if (amount + fixedUnits(fee) <= balance) return null;
  const headroom = Math.min(chi + 1, feePolicy.maxTxChi);
  const spendable = balance - fixedUnits(feeReservation(headroom, feePolicy));
  const max = spendable > 0n ? spendable - (spendable % SUGGESTED_STEP) : 0n;
  return { fee, max: fixedText(max) };
}

/** What a call that spends `amount` costs, and what its spender lacks for amount and fee together. */
export interface SpendEstimate<E> {
  estimate: E;
  feePolicy: XianFeePolicy;
  shortfall: NativeSpendShortfall | null;
}

/**
 * Estimates a call that spends `amount`. `balance` is the XIAN balance when it
 * spends XIAN, else null. The node sets the fee aside before it simulates, so a
 * call that lacks only the fee needs a smaller simulation to find the fee.
 */
export async function estimateSpend<E extends { supply: number; feePolicy?: XianFeePolicy }>(input: {
  balance: string | null | undefined;
  amount: string;
  estimate: (amount: string) => Promise<E>;
  policy: () => Promise<XianFeePolicy>;
}): Promise<SpendEstimate<E>> {
  const { balance, amount } = input;
  const spend = async (asked: string): Promise<SpendEstimate<E>> => {
    const estimate = await input.estimate(asked);
    const feePolicy = estimate.feePolicy ?? await input.policy();
    return { estimate, feePolicy, shortfall: nativeSpendShortfall({ balance, amount, chi: estimate.supply, feePolicy }) };
  };
  try {
    return await spend(amount);
  } catch (error) {
    const [wanted, held] = [unitsOf(amount), unitsOf(balance)];
    if (wanted == null || held == null) throw error;
    const part = await estimateSmallerSpend(spend, wanted, held);
    if (!part?.shortfall) throw error;
    return part;
  }
}

// Half usually gives a usable swap quote. If even that leaves too little
// for the fee, try the smallest amount Max can suggest.
async function estimateSmallerSpend<E>(
  spend: (asked: string) => Promise<SpendEstimate<E>>, wanted: bigint, balance: bigint
) {
  const half = (wanted < balance ? wanted : balance) / 2n;
  const part = await spend(fixedText(half)).catch(() => null);
  if (part || half <= SUGGESTED_STEP) return part;
  return spend(fixedText(SUGGESTED_STEP)).catch(() => null);
}

export function nativeShortfallMessage(shortfall: NativeSpendShortfall): string {
  return shortfall.max === "0"
    ? `Your XIAN balance does not cover the network fee (${shortfall.fee} XIAN).`
    : `The amount plus the network fee (${shortfall.fee} XIAN) exceeds your XIAN balance. You can spend at most ${shortfall.max} XIAN.`;
}
