import React from "react";
import { executionFee, feeReservation, type XianFeePolicy } from "@xian-tech/client";
import { formatFee } from "../lib/unused-chi";
import { Fact } from "./Card";

/** The execution estimate can be lower than the amount reserved for the supplied budget. */
export function ReviewFees({ estimate, policy }: {
  estimate: { estimated: number; supply: number };
  policy: XianFeePolicy;
}) {
  const { estimated, supply } = estimate;
  return <>
    <Fact label="Estimated fee" value={formatFee(estimated, policy)} />
    {feeReservation(supply, policy) !== executionFee(estimated, policy) &&
      <Fact label="Fee limit" value={formatFee(supply, policy, true)} />}
  </>;
}
