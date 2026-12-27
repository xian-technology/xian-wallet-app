import { useEffect, useState } from "react";
import { stakeToFetch } from "@xian-tech/client";
import type { XianRpcClient } from "./rpc-client";

/**
 * How much taken out stake is free and waits to be moved to the wallet, or null.
 * It is looked for again whenever `balances` are new.
 */
export function useStakeToFetch(
  rpc: XianRpcClient,
  account: string | undefined,
  network: string | undefined,
  watching: boolean,
  balances?: object
): string | null {
  const [found, setFound] = useState<{ account?: string; network?: string; amount: string | null }>({ amount: null });

  useEffect(() => {
    if (!watching || !account) return;
    let current = true;
    // Without an answer, what is known stays.
    void (async () => stakeToFetch(rpc.accountReader(), account))().then((amount) => {
      if (current) setFound({ account, network, amount });
    }, () => undefined);
    return () => { current = false; };
  }, [rpc, account, network, watching, balances]);

  return found.account === account && found.network === network ? found.amount : null;
}
