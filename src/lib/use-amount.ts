import { useState } from "react";

import { typedDecimal } from "./typed-decimal";

/** An amount as typed, or all there is ("Max"), which follows the balance until something is typed. */
export function useAmount(known: string | null) {
  const balance = known ?? "";
  const [typed, setAmount] = useState<string | null>("");
  return {
    amount: typed ?? balance,
    isMax: typed === null,
    setAmount,
    typeAmount: (text: string) => setAmount((before) => typedDecimal(before ?? balance, text)),
    takeAll: () => setAmount(null)
  };
}
