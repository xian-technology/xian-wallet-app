import { useCallback, useEffect, useRef, useState } from "react";
import { upgradeNotice } from "@xian-tech/client";
import type { createWalletController, WalletUpgrade } from "./wallet-controller";

/** How often it is looked again without an answer, and while the account needs something. */
const LOOK_AGAIN_MS = 5_000;

/**
 * Where the account in use stands on its way to new keys; null until its network answered.
 * `refresh` runs when the search for old accounts chose another one.
 */
export function useUpgrade({ controller, account, address, watching, refresh }: {
  controller: Pick<ReturnType<typeof createWalletController>, "getUpgrade">;
  /** The address on its network: another one asks anew. */
  account: string;
  address: string | undefined;
  watching: boolean;
  refresh: () => Promise<void>;
}): { upgrade: WalletUpgrade | null; checkUpgrade: () => Promise<WalletUpgrade | null> } {
  const [known, setKnown] = useState<{ account: string; upgrade: WalletUpgrade } | null>(null);
  const asked = useRef(0);

  const checkUpgrade = useCallback(async () => {
    const id = ++asked.current;
    const upgrade = await controller.getUpgrade();
    if (id !== asked.current) return upgrade;
    setKnown({ account, upgrade });
    if (upgrade.publicKey !== address) await refresh();
    return upgrade;
  }, [controller, account, address, refresh]);

  const upgrade = known?.account === account && known.upgrade.publicKey === address ? known.upgrade : null;
  const waits = upgrade === null || upgradeNotice(upgrade) !== null;
  useEffect(() => {
    if (!watching) return;
    // Without an answer, what is known stays; the network notice says why.
    const look = () => void checkUpgrade().catch(() => undefined);
    look();
    if (!waits) return;
    const timer = setInterval(look, LOOK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [checkUpgrade, watching, waits]);

  return { upgrade, checkUpgrade };
}
