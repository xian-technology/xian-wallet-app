import type { TransactionSubmission } from "@xian-tech/client";
import { isPrivatePaymentCall, privatePaymentMessage } from "@xian-tech/client/matrict-product";
import type { SendOutcome } from "./rpc-client";

type Call = Parameters<typeof isPrivatePaymentCall>[0];

/** Only the wallet's recovery flow should receive the original node response. */
export function siteSubmission(call: Call, result: TransactionSubmission): unknown {
  if (!isPrivatePaymentCall(call)) return result;
  const { submitted, admission, finalized, txHash, mode, nonce, chiSupplied, receipt } = result;
  const summary = { submitted, admission, finalized, txHash, mode, nonce, chiSupplied, response: {} };
  if (finalized && receipt) {
    return { ...summary, receipt: { success: receipt.success, txHash, response: {} } };
  }
  if (admission === "accepted") return summary;
  return { ...summary, message: privatePaymentMessage(admission, result.message) };
}

/** Advanced calls can invoke the same pool operations as the Private XIAN screen. */
export function displayedOutcome(call: Call, result: SendOutcome): SendOutcome {
  if (!isPrivatePaymentCall(call)) return result;
  const { message, ...safe } = result;
  if (safe.executionFailed) return { ...safe, message: "The private transaction failed. The network kept its fee." };
  if (safe.finalized || safe.admission === "accepted") return safe;
  return {
    ...safe,
    privatePending: safe.admission === "unknown",
    message: privatePaymentMessage(safe.admission, message),
  };
}
