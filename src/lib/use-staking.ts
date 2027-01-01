import { useCallback, useEffect, useRef, useState } from "react";
import { rewardsReceived, stakingOverview, type StakingOverview, type XianFeePolicy } from "@xian-tech/client";
import { selectedAccountKey } from "./network-security";
import { OperationQueue } from "./operation-queue";
import { useAppState } from "./use-app-state";
import { useWallet } from "./wallet-context";

/** How long to wait before asking again for the date of taken out stake. */
const DATE_DELAY_MS = 1_500;
/** A timer counts milliseconds in 31 bits; the page is not open for days anyway. */
const LONGEST_WAIT_MS = 86_400_000;

export interface AccountStaking {
  /** Null on a network without staking, undefined until it is known. */
  overview: StakingOverview | null | undefined;
  /** Rewards so far; null if the node keeps no history, undefined until it is known. */
  received: string | null | undefined;
  feePolicy: XianFeePolicy | null;
  /** Why the last read failed. What was known before stays. */
  error: string | null;
}

const UNKNOWN: AccountStaking = { overview: undefined, received: undefined, feePolicy: null, error: null };

/** The staking of the account in use. */
export function useStaking() {
  const { state, rpc } = useWallet();
  const key = selectedAccountKey(state);
  const account = state.publicKey ?? "";
  const front = useAppState() !== "background";
  const current = useRef(key);
  current.current = key;
  const queue = useRef(new OperationQueue()).current;
  const [found, setFound] = useState({ key, ...UNKNOWN });

  /** One read at a time: a node answers only a few such questions at once. */
  const reload = useCallback((): Promise<StakingOverview | null> => {
    const learn = (news: Partial<AccountStaking>) => {
      if (current.current === key) setFound((before) => ({ ...(before.key === key ? before : { key, ...UNKNOWN }), ...news }));
    };
    const reading = queue.run(async () => {
      try {
        const overview = await stakingOverview(rpc.accountReader(), account);
        learn({ overview, feePolicy: await rpc.getFeePolicy().catch(() => null), error: null });
        return overview;
      } catch (error) {
        learn({ error: error instanceof Error ? error.message : String(error) });
        throw error;
      }
    });
    // The history takes longer and is the least important: nobody waits for it.
    void reading.then(async (overview) => {
      if (overview) learn({ received: await queue.run(() => rewardsReceived(rpc.accountReader(), account)) });
    }).catch(() => undefined);
    return reading;
  }, [rpc, account, key, queue]);

  useEffect(() => {
    if (front) void reload().catch(() => undefined);
  }, [reload, front]);

  useStakeDates(found.overview, reload);
  const { key: owner, ...known } = found;
  return { ...(owner === key ? known : UNKNOWN), reload };
}

/** The network sets a date with one of the next blocks, and a date that comes changes the page. */
function useStakeDates(overview: StakingOverview | null | undefined, reload: () => Promise<unknown>): void {
  const [, draw] = useState(0);
  useEffect(() => {
    const dates = overview?.leaving.map(({ free }) => free) ?? [];
    const waits = dates.map((free) => (free ?? 0) - Date.now()).filter((wait) => wait > 0 && wait < LONGEST_WAIT_MS);
    if (!dates.includes(null) && waits.length === 0) return;
    const timer = dates.includes(null)
      ? setTimeout(() => void reload().catch(() => undefined), DATE_DELAY_MS)
      : setTimeout(() => draw((count) => count + 1), Math.min(...waits));
    return () => clearTimeout(timer);
  });
}
