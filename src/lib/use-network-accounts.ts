import { useEffect, useState } from "react";
import { ACCOUNT_TEXT } from "@xian-tech/client";
import type { createWalletController } from "./wallet-controller";

/** How often it is asked again until the network confirmed the address, or after a failed answer. */
const ASK_AGAIN_MS = 5_000;
const LOOK_EVERY_MS = 30_000;

/** Whether the account in use has an address, and whether its network confirmed it. */
export type AddressState = "none" | "unchecked" | "checked";

/**
 * Keeps the address of the account in use right for its network. `refresh` runs when what is
 * known changed. Returns the warning about a node that says something else than was learned.
 */
export function useNetworkAccounts({ controller, network, address, open, watching, refresh }: {
  controller: Pick<ReturnType<typeof createWalletController>, "addNewAccounts" | "meetNetwork">;
  /** Another one is asked anew. */
  network: string;
  address: AddressState;
  /** Whether the wallet can be read, with or without a network. */
  open: boolean;
  watching: boolean;
  refresh: () => Promise<void>;
}): string | undefined {
  const [odd, setOdd] = useState<string | null>(null);
  useEffect(() => {
    // A wallet of an earlier version may lack its new address, and needs no network to find it.
    if (!open || address !== "none") return;
    void controller.addNewAccounts().then((changed) => changed ? refresh() : undefined).catch(() => undefined);
  }, [controller, open, address, refresh]);
  useEffect(() => {
    if (!watching) return;
    let timer: ReturnType<typeof setTimeout>, current = true;
    const look = async () => {
      // Without an answer, what is known stays; the network notice says why.
      const answer = await controller.meetNetwork().catch(() => null);
      // What it learned is stored by now, so no later answer would say it again.
      if (answer?.changed) await refresh().catch(() => undefined);
      if (!current) return;
      if (answer) setOdd(answer.contradiction ? network : null);
      timer = setTimeout(() => void look(), answer && address === "checked" ? LOOK_EVERY_MS : ASK_AGAIN_MS);
    };
    void look();
    return () => { current = false; clearTimeout(timer); };
  }, [controller, network, address, watching, refresh]);
  return odd === network ? ACCOUNT_TEXT.contradiction : undefined;
}
