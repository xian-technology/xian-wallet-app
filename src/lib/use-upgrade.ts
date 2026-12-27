import { useCallback, useEffect, useRef, useState } from "react";
import { upgradeNotice } from "@xian-tech/client";
import type { createWalletController, WalletKeyChange, WalletUpgrade } from "./wallet-controller";

/** How often it is looked again without an answer, and while the account needs something. */
const LOOK_AGAIN_MS = 5_000;

interface Watched {
  /** The address on its network: another one asks anew. */
  account: string;
  address: string | undefined;
  watching: boolean;
}

/** Where the account in use stands with its keys; null until its network answered. */
function useKeys<T extends { publicKey: string }>(ask: () => Promise<T>, waits: (keys: T) => boolean, { account, address, watching }: Watched) {
  const [known, setKnown] = useState<{ account: string; keys: T } | null>(null);
  const asked = useRef(0);

  const check = useCallback(async () => {
    const id = ++asked.current;
    const keys = await ask();
    if (id !== asked.current) return keys;
    setKnown({ account, keys });
    return keys;
  }, [ask, account]);

  const keys = known?.account === account && known.keys.publicKey === address ? known.keys : null;
  const again = keys === null || waits(keys);
  useEffect(() => {
    if (!watching) return;
    // Without an answer, what is known stays; the network notice says why.
    const look = () => void check().catch(() => undefined);
    look();
    if (!again) return;
    const timer = setInterval(look, LOOK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [check, watching, again]);

  return { keys, check };
}

type Controller = ReturnType<typeof createWalletController>;
const needsSomething = (upgrade: WalletUpgrade) => upgradeNotice(upgrade) !== null;
/** The network, or somebody who sends XIAN, has to do something. */
const waitsForOthers = (change: WalletKeyChange) => change.state === "sent" || (change.state === "open" && change.missing !== null);

/** An old account on its way to new keys. */
export function useUpgrade({ controller, ...watched }: Watched & { controller: Pick<Controller, "getUpgrade"> }) {
  const { keys: upgrade, check: checkUpgrade } = useKeys(controller.getUpgrade, needsSomething, watched);
  return { upgrade, checkUpgrade };
}

/** An account of the recovery phrase on its way to other keys. */
export function useKeyChange({ controller, ...watched }: Watched & { controller: Pick<Controller, "getKeyChange"> }) {
  const { keys: change, check: checkChange } = useKeys(controller.getKeyChange, waitsForOthers, watched);
  return { change, checkChange };
}
