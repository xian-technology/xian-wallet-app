import { useCallback, useEffect, useRef, useState } from "react";
import type { createWalletController, WalletKeyChange, WalletUpgrade } from "./wallet-controller";

/** The pause before it is looked again without an answer, and while something can still happen. */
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
    let timer: ReturnType<typeof setTimeout> | undefined, stopped = false;
    // One look at a time: a slow phone needs longer than the pause, and a newer look discards the older one.
    const look = async () => {
      // Without an answer, what is known stays; the network notice says why.
      await check().catch(() => undefined);
      if (again && !stopped) timer = setTimeout(() => void look(), LOOK_AGAIN_MS);
    };
    void look();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [check, watching, again]);

  return { keys, check };
}

type Controller = ReturnType<typeof createWalletController>;
/** Changed keys come back only from their file, and then the page looks by itself. */
const onItsWay = ({ state }: WalletUpgrade) => state === "open" || state === "sent";
/** The network, or somebody who sends XIAN, has to do something. */
const waitsForOthers = (change: WalletKeyChange) => {
  const open = "again" in change ? change.again : change;
  return open.state === "sent" || (open.state === "open" && open.missing !== null);
};

/** An old account on its way to new keys. */
export function useUpgrade({ controller, ...watched }: Watched & { controller: Pick<Controller, "getUpgrade"> }) {
  const { keys: upgrade, check: checkUpgrade } = useKeys(controller.getUpgrade, onItsWay, watched);
  return { upgrade, checkUpgrade };
}

/** An account of the recovery phrase on its way to other keys. */
export function useKeyChange({ controller, ...watched }: Watched & { controller: Pick<Controller, "getKeyChange"> }) {
  const { keys: change, check: checkChange } = useKeys(controller.getKeyChange, waitsForOthers, watched);
  return { change, checkChange };
}
