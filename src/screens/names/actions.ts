import { nameCalls, namePrice, nameStanding, ownedPicture, xianName, type NameOffer, type NameStanding, type NftPicture } from "@xian-tech/client";
import { fixedUnits } from "@xian-tech/dex";
import { formatBalance } from "../../lib/format";
import { nativeSpendShortfall } from "../../lib/native-fee";
import type { SendOutcome } from "../../lib/rpc-client";
import { sendCall, type SendingPage } from "../../lib/send-call";
import { rememberName } from "../../lib/storage";
import { transactionSucceeded } from "../../lib/transaction-notifications";
import type { useNames } from "../../lib/use-names";
import type { useTask } from "../../lib/use-task";
import { callOf, isApproved, isPaid, textOf, type NameChange, type NamesStep, type PaidNameChange } from "./changes";

/** What the actions of the names screen work with. */
export interface NamesFlow extends SendingPage {
  account: string;
  /** In XIAN; not known before the first answer. */
  balance: string | null | undefined;
  names: ReturnType<typeof useNames>;
  run: ReturnType<typeof useTask>["run"];
  /** Where the user is now: an answer that arrives after they went elsewhere is dropped. */
  at: { readonly current: NamesStep };
  go: (step: NamesStep) => void;
  /** Covers the screen while a transaction is on its way. */
  setSending: (label: string | null) => void;
}

const STANDING_TEXT: Record<Exclude<NameStanding, "free" | "own">, string> = {
  taken: "This name belongs to somebody else.",
  contract: "This is the name of a contract. It cannot be registered.",
  invalid: "A name has 3 to 32 characters: a to z and digits."
};

const APPROVAL_LABELS = { sent: "Approval sent.", finalized: "Approval complete.", accepted: "Approval accepted.", failed: "Approval failed." };

export const xian = (amount: string | null | undefined) => `${formatBalance(amount, undefined)} XIAN`;

/** Opens a name of the account, or offers a free one. */
export function lookUp(flow: NamesFlow, text: string) {
  const { wallet, account, names, at, go } = flow;
  return flow.run(async () => {
    const from = at.current;
    const standing = await nameStanding(wallet.rpc.accountReader(), text, account);
    if (at.current !== from) return;
    const name = xianName(text) ?? "";
    if (standing === "own") {
      await rememberName(names.key, name);
      if (await names.reload() && at.current === from) go({ at: "name", name });
    } else if (standing !== "free") {
      wallet.showToast(STANDING_TEXT[standing], "warning");
    } else if (names.offer?.open) {
      go({ at: "offer", change: { kind: "register", name, term: "period" } });
    } else {
      wallet.showToast("This name is free, but this network does not register new names at the moment.", "warning");
    }
  });
}

/** Estimates the change and shows it with its fee. */
export function openReview(flow: NamesFlow, change: NameChange, offer = flow.names.offer) {
  const { wallet: { rpc }, account, balance, review, at, go } = flow;
  return flow.run(async () => {
    const from = at.current;
    const context = review.capture();
    const estimate = await rpc.estimateChi({ sender: account, ...callOf(change) });
    const feePolicy = estimate.feePolicy ?? await rpc.getFeePolicy();
    if (at.current !== from) return;
    const amount = isPaid(change) && offer ? namePrice(offer, change.term) : "0";
    const shortfall = nativeSpendShortfall({ balance, amount, chi: estimate.supply, feePolicy });
    if (shortfall) throw new Error(`Your balance does not cover this and the network fee of ${shortfall.fee} XIAN.`);
    if (review.confirm(context)) go({ at: "review", change, from, estimate, feePolicy });
  });
}

/** Lets the registry take exactly the price that is shown, then goes on to the review. */
export async function approve(flow: NamesFlow, change: PaidNameChange, offer: NameOffer): Promise<void> {
  const { balance, names, review, at, setSending } = flow;
  const price = namePrice(offer, change.term);
  if (balance != null && fixedUnits(balance) < fixedUnits(price)) {
    flow.wallet.showToast(`The name costs ${xian(price)}. This account has ${xian(balance)}.`, "danger");
    return;
  }
  const from = at.current;
  review.confirm(review.capture());
  setSending(`Approving ${xian(price)}…`);
  await sendCall(flow, nameCalls.approve(price), APPROVAL_LABELS);
  const next = await names.reload();
  if (at.current !== from) return;
  // The price may have risen meanwhile: then the offer shows the new one.
  if (next?.offer && isApproved(next.offer, change.term)) await openReview(flow, change, next.offer);
  setSending(null);
}

export async function sendChange(flow: NamesFlow, { change, estimate }: Extract<NamesStep, { at: "review" }>): Promise<SendOutcome> {
  const { names, at, go, setSending } = flow;
  const from = at.current;
  const text = textOf(change);
  setSending(`${text.sending} ${change.name}…`);
  // First, since the app may be closed before the answer.
  if (change.kind === "register") await rememberName(names.key, change.name);
  const result = await sendCall(flow, callOf(change), { finalized: text.done, accepted: text.done, failed: text.failed }, { estimate });
  const next = transactionSucceeded(result) ? await stepAfter(names, change.name) : from;
  if (at.current === from) {
    go(next);
    setSending(null);
  }
  return result;
}

/** The changed name, or the list when the node does not show it yet. */
async function stepAfter(names: NamesFlow["names"], name: string): Promise<NamesStep> {
  const found = await names.reload();
  return found?.owned.names.some((owned) => owned.name === name) ? { at: "name", name } : { at: "list" };
}

export async function lookUpPicture(flow: NamesFlow, name: string, text: string): Promise<void> {
  const { wallet, account, at } = flow;
  const from = at.current;
  let picture: NftPicture | null = null;
  await flow.run(async () => {
    picture = await ownedPicture(wallet.rpc.accountReader(), account, text);
    if (!picture) wallet.showToast("This account has no such NFT with a picture on the chain.", "warning");
  });
  if (picture && at.current === from) await openReview(flow, { kind: "picture", name, picture });
}
