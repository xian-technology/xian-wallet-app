import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { createHash } from "node:crypto";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { decodeSubmittedTransaction, type XianSignedTransaction } from "@xian-tech/client";
import { activityNetworkKey, loadLocalActivityTxs } from "../local-activity";
import { XianRpcClient } from "../rpc-client";

const PRIVATE_KEY = "11".repeat(32);
jest.mock("../wallet-controller", () => {
  const { Ed25519Signer } = jest.requireActual<typeof import("@xian-tech/client")>("@xian-tech/client");
  return {
    loadUnlockedWalletMaterial: async () => {
      const privateKey = "11".repeat(32);
      return { privateKey, state: { publicKey: new Ed25519Signer(privateKey).address } };
    },
    signWalletTransaction: (client: import("@xian-tech/client").XianClient, key: string,
                            tx: import("@xian-tech/client").XianUnsignedTransaction) =>
      client.signTx(tx, new Ed25519Signer(key))
  };
});

/** A chain that runs each nonce once, behind a connection that can lose what passes. */
let nonce: number, paid: number[], onItsWay: string[], loses: "nothing" | "transaction" | "reply";
/** What the node does with a broadcast instead, if anything. */
let broadcast: (() => Response | Promise<Response> | void) | undefined;
const hashOf = (tx: string) => createHash("sha256").update(Buffer.from(tx, "base64")).digest("hex").toUpperCase();
const executed = new Set<string>();
function arrive(tx: string): boolean {
  const { payload } = decodeSubmittedTransaction(Buffer.from(tx, "base64"), "xian_vm_v2") as XianSignedTransaction;
  if (Number(payload.nonce) !== nonce) return false;
  nonce++;
  paid.push(Number(payload.kwargs.amount));
  executed.add(hashOf(tx));
  return true;
}
const json = (result: unknown) => new Response(JSON.stringify({ result }), { status: 200 });

let now: number;
const minutes = (count: number) => { now += count * 60_000; };
/** The app as it is after a start: only what is stored is left. */
function start(): (amount: number, extra?: object) => Promise<{ finalized: boolean; admission: string }> {
  const client = new XianRpcClient("http://127.0.0.1:26657", { expectedChainId: "lossy" });
  client.receiptWithin = async (hash) => executed.has(hash!) ? { txHash: hash, success: true } as never : null;
  return (amount, extra) => client.sendTransaction({
    privateKey: PRIVATE_KEY, contract: "currency", function: "transfer",
    kwargs: { to: "ab".repeat(32), amount }, chi: 500, ...extra
  });
}
type State = { publicKey: string; rpcUrl: string };
const unlockedState = async () => (await jest.requireMock<{ loadUnlockedWalletMaterial(): Promise<{ state: State }> }>("../wallet-controller")
  .loadUnlockedWalletMaterial()).state;
/** A site sends a transaction that it built itself. */
async function forSite(amount: number) {
  const client = new XianRpcClient("http://127.0.0.1:26657", { expectedChainId: "lossy" });
  const { publicKey: sender } = await unlockedState();
  return client.sendSignedTransaction(await client.signTransaction(PRIVATE_KEY, {
    payload: { chain_id: "lossy", chi_supplied: 500, contract: "currency", function: "transfer", kwargs: { to: "ab".repeat(32), amount }, nonce, sender }
  }));
}
const OPEN = /earlier transaction of this account is not confirmed yet.*after 10 minutes/;

/** Hold the original broadcast through every assertion, then release its SDK deadline timer. */
async function duringInterruptedSend(send: () => Promise<unknown>, check: () => Promise<void>) {
  let release!: (response: Response) => void;
  const response = new Promise<Response>(resolve => { release = resolve; });
  const interrupted = new Promise<void>(sent => {
    broadcast = () => { sent(); return response; };
  });
  const sending = send();
  await interrupted;
  broadcast = undefined;
  try {
    await check();
  } finally {
    release(json({ code: 1, hash: "", log: "test ended" }));
    await sending;
  }
}

beforeEach(async () => {
  [nonce, paid, onItsWay, loses] = [7, [], [], "nothing"];
  broadcast = undefined;
  executed.clear();
  await AsyncStorage.clear();
  now = 1_800_000_000_000;
  jest.spyOn(Date, "now").mockImplementation(() => now);
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === "/status") return json({ node_info: { network: "lossy" } });
    if (url.pathname === "/abci_query") return json({ response: { code: 0, value: btoa(String(nonce)) } });
    if (!String(init?.body).includes("broadcast_tx")) return new Response(JSON.stringify({ error: { code: -32603, message: "tx not found" } }), { status: 200 });
    const answer = broadcast?.();
    if (answer) return answer;
    const { tx } = JSON.parse(String(init?.body)).params;
    if (loses === "transaction") {
      onItsWay.push(tx);
      throw new Error("connection lost");
    }
    const code = arrive(tx) ? 0 : 1;
    if (loses === "reply") throw new Error("connection lost");
    return json({ code, hash: hashOf(tx), log: "bad nonce" });
  }) as never;
});

describe("sending again after a transaction got lost", () => {
  it.each([["in the same app", false], ["after a restart", true]])("works after ten minutes %s, and not before", async (_where, restarts) => {
    let send = start();
    const next = () => { if (restarts) send = start(); return send(2); };
    loses = "transaction";
    await expect(send(1)).resolves.toMatchObject({ admission: "unknown", finalized: false });
    loses = "nothing";
    await expect(next()).rejects.toThrow(OPEN);
    minutes(9.9);
    await expect(next()).rejects.toThrow(OPEN);
    expect(paid).toEqual([]);
    minutes(0.1);
    await expect(next()).resolves.toMatchObject({ admission: "accepted", finalized: true });
    await expect(send(3)).resolves.toMatchObject({ finalized: true });
    expect(paid).toEqual([2, 3]);
  });

  it.each(["before", "after"])("pays once when the lost transaction arrives %s the new one", async (order) => {
    const send = start();
    loses = "transaction";
    await send(1);
    minutes(10);
    loses = "nothing";
    if (order === "before") {
      // It runs after the wallet read the nonce and before the new one gets there.
      broadcast = () => { if (onItsWay.length > 0) arrive(onItsWay.pop()!); };
      await expect(send(2)).resolves.toMatchObject({ admission: "rejected" });
      expect(paid).toEqual([1]);
    } else {
      await expect(send(2)).resolves.toMatchObject({ finalized: true });
      expect(arrive(onItsWay.pop()!)).toBe(false);
      expect(paid).toEqual([2]);
    }
    await expect(send(4)).resolves.toMatchObject({ finalized: true });
  });

  it("works after ten minutes when the node did not say what became of it", async () => {
    const send = start();
    broadcast = () => json({ code: 1, codespace: "mempool", log: "tx already exists in mempool" });
    await expect(send(1)).resolves.toMatchObject({ admission: "unknown", finalized: false });
    broadcast = undefined;
    await expect(send(2)).rejects.toThrow(OPEN);
    minutes(10);
    await expect(send(2)).resolves.toMatchObject({ finalized: true });
  });

  it("goes on at once when only the reply was lost", async () => {
    const send = start();
    loses = "reply";
    await expect(send(1)).resolves.toMatchObject({ admission: "unknown", finalized: true });
    loses = "nothing";
    await expect(send(2)).resolves.toMatchObject({ finalized: true });
    expect(paid).toEqual([1, 2]);
  });

  it("forgets a nonce once its transaction ran", async () => {
    await start()(1);
    expect(await AsyncStorage.getItem("xian_pending_sends")).toBe("[]");
    nonce = 7; // The chain of a developer begins anew.
    await expect(start()(2)).resolves.toMatchObject({ finalized: true });
  });

  it("is not held longer by a clock that was set back", async () => {
    loses = "transaction";
    await start()(1);
    loses = "nothing";
    minutes(-24 * 60);
    await expect(start()(2)).resolves.toMatchObject({ finalized: true });
  });

  it("sends the second of two in a row neither beside nor instead of a lost first", async () => {
    const send = start();
    loses = "transaction";
    const [first, second] = await Promise.allSettled([send(1), send(2)]);
    expect(first).toMatchObject({ status: "fulfilled", value: { admission: "unknown" } });
    expect(second).toMatchObject({ status: "rejected", reason: { message: expect.stringMatching(OPEN) } });
    expect(onItsWay).toHaveLength(1);
    loses = "nothing";
    await expect(send(3)).rejects.toThrow(OPEN);
  });

  it("holds the nonce that a site chose for its transaction, too", async () => {
    loses = "transaction";
    await expect(forSite(1)).rejects.toThrow();
    loses = "nothing";
    await expect(start()(2)).rejects.toThrow(OPEN);
    await expect(forSite(3)).rejects.toThrow(OPEN);
    minutes(10);
    await expect(forSite(4)).resolves.toMatchObject({ admission: "accepted" });
    expect(paid).toEqual([4]);
  });

  it("does not hold the nonce of a transaction the node refused", async () => {
    const send = start();
    broadcast = () => json({ code: 1, hash: "", log: "no" });
    await expect(send(1)).resolves.toMatchObject({ admission: "rejected" });
    broadcast = undefined;
    await expect(start()(2)).resolves.toMatchObject({ finalized: true });
  });
});

describe("an app that ends in the middle of a send", () => {
  it("sends nothing that it could not remember", async () => {
    jest.spyOn(AsyncStorage, "setItem").mockRejectedValueOnce(new Error("disk full"));
    await expect(start()(1)).rejects.toThrow("disk full");
    expect(paid).toEqual([]);
    await expect(start()(2)).resolves.toMatchObject({ finalized: true });
  });

  it("preserves the journal error when even releasing the nonce fails and allows retry after storage recovers", async () => {
    const client = new XianRpcClient("http://127.0.0.1:26657", { expectedChainId: "lossy" });
    const call = { privateKey: PRIVATE_KEY, contract: "currency", function: "transfer", kwargs: { to: "ab".repeat(32), amount: 1 }, chi: 500 };
    await expect(client.sendCall({ ...call, onPreparedTransaction: async () => {
      jest.spyOn(AsyncStorage, "setItem").mockRejectedValueOnce(new Error("disk full"));
      throw new Error("journal failed");
    } })).rejects.toThrow("journal failed");
    expect(paid).toEqual([]);
    await expect(client.sendCall(call)).resolves.toMatchObject({ admission: "accepted" });
    expect(paid).toEqual([1]);
  });

  it("holds the nonce from before the broadcast on", async () => {
    await duringInterruptedSend(() => start()(1), async () => {
      await expect(start()(2)).rejects.toThrow(OPEN);
      minutes(10);
      await expect(start()(2)).resolves.toMatchObject({ finalized: true });
      expect(paid).toEqual([2]);
    });
  });

  it("frees the nonce when the transaction was never handed over", async () => {
    const client = new XianRpcClient("http://127.0.0.1:26657", { expectedChainId: "lossy" });
    const call = { privateKey: PRIVATE_KEY, contract: "currency", function: "transfer", kwargs: { to: "ab".repeat(32), amount: 1 }, chi: 500 };
    await expect(client.sendCall({ ...call, onPreparedTransaction: async () => { throw new Error("journal full"); } })).rejects.toThrow("journal full");
    await expect(start()(2)).resolves.toMatchObject({ finalized: true });
    expect(paid).toEqual([2]);
  });
});

describe("Activity", () => {
  const listed = async () => (await loadLocalActivityTxs(activityNetworkKey(await unlockedState())))
    .map((tx) => [tx.contract, (tx.payload as { kwargs: { amount: number } }).kwargs.amount, tx.local_status]);

  it.each([["the wallet", () => start()(1)], ["a site", () => forSite(1)]])("lists what %s sends before it goes out", async (_who, send) => {
    await duringInterruptedSend(send, async () => {
      expect(await listed()).toEqual([["currency", 1, "pending"]]);
    });
  });

  it("says that the node refused a transaction", async () => {
    broadcast = () => json({ code: 1, hash: "", log: "no" });
    await expect(start()(1)).resolves.toMatchObject({ admission: "rejected" });
    expect(await listed()).toEqual([["currency", 1, "rejected"]]);
  });

  it("lists nothing that never went out, and its own failure stops no payment", async () => {
    loses = "transaction";
    await start()(1);
    loses = "nothing";
    await expect(start()(2)).rejects.toThrow(OPEN);
    expect(await listed()).toEqual([["currency", 1, "pending"]]);
    minutes(10);
    const setItem = jest.mocked(AsyncStorage.setItem);
    const store = setItem.getMockImplementation()!;
    setItem.mockImplementation(async (key, value) => {
      if (key === "xian_local_activity") throw new Error("disk full");
      return store(key, value);
    });
    await expect(start()(3)).resolves.toMatchObject({ finalized: true });
    setItem.mockImplementation(store);
  });
});
