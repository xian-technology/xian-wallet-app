import type { XianFeePolicy } from "@xian-tech/client";
import { nameCalls, namePrice, type NameCall, type NameOffer, type NameTerm, type NftPicture } from "@xian-tech/client";
import { fixedUnits } from "@xian-tech/dex";
import type { ChiEstimate } from "../../lib/rpc-client";

/** A change that costs the price of a name. */
export interface PaidNameChange {
  kind: "register" | "renew";
  name: string;
  term: NameTerm;
}

export type NameChange =
  | PaidNameChange
  | { kind: "choose" | "unpicture"; name: string }
  | { kind: "picture"; name: string; picture: NftPicture };

/** Where the user is on the names screen. */
export type NamesStep =
  | { at: "list" }
  | { at: "name"; name: string }
  | { at: "offer"; change: PaidNameChange }
  | { at: "pictures"; name: string }
  | { at: "review"; change: NameChange; from: NamesStep; estimate: ChiEstimate; feePolicy: XianFeePolicy };

interface ChangeText {
  title: string;
  send: string;
  sending: string;
  done: string;
  failed: string;
}

const CHANGE_TEXT: Record<NameChange["kind"] | "keep", ChangeText> = {
  register: { title: "Register this name", send: "Register name", sending: "Registering", done: "Name registered.", failed: "The name was not registered." },
  renew: { title: "Renew this name", send: "Renew name", sending: "Renewing", done: "Name renewed.", failed: "The name was not renewed." },
  keep: { title: "Keep this name forever", send: "Keep forever", sending: "Buying", done: "This name is yours forever.", failed: "The name did not change." },
  choose: { title: "Show this name for your account", send: "Use this name", sending: "Choosing", done: "This is your name now.", failed: "Your name did not change." },
  picture: { title: "Set this picture", send: "Set picture", sending: "Setting the picture of", done: "Picture set.", failed: "The picture was not set." },
  unpicture: { title: "Remove the picture", send: "Remove picture", sending: "Removing the picture of", done: "Picture removed.", failed: "The picture was not removed." }
};

export function textOf(change: NameChange): ChangeText {
  return CHANGE_TEXT[change.kind === "renew" && change.term === "forever" ? "keep" : change.kind];
}

export function callOf(change: NameChange): NameCall {
  switch (change.kind) {
    case "register":
      return nameCalls.register(change.name, change.term);
    case "renew":
      return nameCalls.renew(change.name, change.term);
    case "choose":
      return nameCalls.choose(change.name);
    case "picture":
      return nameCalls.picture(change.name, change.picture.avatar);
    case "unpicture":
      return nameCalls.picture(change.name, null);
  }
}

export function isPaid(change: NameChange): change is PaidNameChange {
  return change.kind === "register" || change.kind === "renew";
}

export function isApproved(offer: NameOffer, term: NameTerm): boolean {
  return fixedUnits(offer.approved) >= fixedUnits(namePrice(offer, term));
}

export function stepBefore(step: NamesStep): NamesStep {
  switch (step.at) {
    case "review":
      return step.from;
    case "offer":
      return step.change.kind === "renew" ? { at: "name", name: step.change.name } : { at: "list" };
    case "pictures":
      return { at: "name", name: step.name };
    default:
      return { at: "list" };
  }
}

export function titleOf(step: NamesStep): string {
  if (step.at === "offer") return step.change.kind === "renew" ? "Renew" : "Register";
  return { list: "Names", name: "Name", pictures: "Picture", review: "Review" }[step.at];
}
