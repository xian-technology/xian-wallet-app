import React from "react";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { describe, expect, it, jest } from "@jest/globals";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { activityNetworkKey, makeLocalActivityTx } from "../../lib/local-activity";
import type { TxHistoryRecord } from "../../lib/rpc-client";
import { ActivityScreen } from "../ActivityScreen";

const mockUseWallet = jest.fn();

jest.mock("../../lib/wallet-context", () => ({ useWallet: () => mockUseWallet() }));
jest.mock("@react-native-async-storage/async-storage", () => ({
  getItem: jest.fn(async () => null),
}));
jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual<object>("@react-navigation/native"),
  useFocusEffect: jest.fn(),
}));

const firstNetwork = { publicKey: "sender", rpcUrl: "http://first", activeNetworkId: "first" };
const secondNetwork = { ...firstNetwork, rpcUrl: "http://second", activeNetworkId: "second" };
const firstNetworkTx: TxHistoryRecord = {
  tx_hash: "TX-1",
  sender: "sender",
  contract: "con_first",
  function: "record",
  success: true,
};
const secondNetworkTx = { ...firstNetworkTx, tx_hash: "TX-2", contract: "con_second" };

function pendingTransfer() {
  return makeLocalActivityTx({
    txHash: "TX-1",
    sender: "sender",
    contract: "currency",
    function: "transfer",
    kwargs: { to: "alice", amount: 1 },
    admission: "unknown",
    finalized: false,
  });
}

const IN_LIST_AND_DETAIL = 2;

describe("ActivityScreen", () => {
  it.each(["pending", "failed"])("keeps %s private approval details out of Activity", async (status) => {
    const pending = status === "pending";
    const tx = {
      ...firstNetworkTx, contract: pending ? "currency" : "con_native_shielded_pool",
      function: pending ? "approve" : "pay", success: false, local: pending,
      local_status: pending ? "pending" : undefined,
      payload: { kwargs: pending
        ? { to: "con_native_shielded_pool", amount: "12", extra: "sensitive memo" }
        : { record: "sensitive record", extra: "sensitive detail" } },
      result: { message: "sensitive message" }
    };
    if (pending) jest.mocked(AsyncStorage.getItem).mockResolvedValueOnce(JSON.stringify({
      [activityNetworkKey(firstNetwork)]: [tx]
    }));
    mockUseWallet.mockReturnValue({
      state: firstNetwork,
      rpc: { getTransactionHistory: async () => pending ? [] : [tx] }
    });
    const screen = await render(<ActivityScreen />);
    await fireEvent.press(await screen.findByText(pending ? "Private XIAN deposit allowance" : "Private XIAN payment"));
    expect(screen.getByText("TX-1")).toBeTruthy();
    expect(screen.queryAllByText(/sensitive/)).toHaveLength(0);
    expect(screen.queryByText("Other arguments")).toBeNull();
    if (pending) expect(screen.getByText("12 XIAN")).toBeTruthy();
  });

  it("keeps an older local entry visible without linking it to the current explorer", async () => {
    jest.mocked(AsyncStorage.getItem).mockResolvedValueOnce(JSON.stringify({
      "first|http://first|sender": [{ ...firstNetworkTx, local: true }]
    }));
    mockUseWallet.mockReturnValue({
      state: { ...firstNetwork, dashboardUrl: "http://current", networkPresets: [{ id: "first", chainId: "new" }] },
      rpc: { getTransactionHistory: async () => [] }
    });
    const screen = await render(<ActivityScreen />);
    await fireEvent.press(await screen.findByText("Chain unknown · con_first.record"));
    expect(screen.getByText(/no saved chain ID/)).toBeTruthy();
    expect(screen.queryByText("View in explorer")).toBeNull();
  });

  it.each(["empty", "unavailable"])(
    "updates an open pending payment after indexed history was initially %s",
    async (initial) => {
      jest.useFakeTimers();
      try {
        const localTx = pendingTransfer();
        let indexed = false;
        const getTransactionHistory = jest.fn(async () => {
          if (indexed) {
            return [{
              ...firstNetworkTx,
              contract: "currency",
              function: "transfer",
              tx_hash: "tx-1",
              block_height: 42,
              success: false,
            }];
          }
          if (initial === "unavailable") throw new Error("Offline");
          return [];
        });
        mockUseWallet.mockReturnValue({
          state: firstNetwork,
          rpc: { getTransactionHistory },
          activityRefreshRequest: { networkKey: activityNetworkKey(firstNetwork), localTx },
        });
        const screen = await render(<ActivityScreen />);
        await fireEvent.press(await screen.findByText(/Pending/));
        expect(screen.getAllByText("Pending")).toHaveLength(IN_LIST_AND_DETAIL);

        indexed = true;
        await act(async () => { await jest.advanceTimersByTimeAsync(1000); });
        expect(screen.queryByText("Pending")).toBeNull();
        expect(screen.getAllByText("Failed")).toHaveLength(IN_LIST_AND_DETAIL);
        expect(screen.getByText("42")).toBeTruthy();

        getTransactionHistory.mockClear();
        await act(async () => { await jest.advanceTimersByTimeAsync(20000); });
        expect(getTransactionHistory).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it("updates an open pending payment when receipt recovery finishes without history", async () => {
    const localTx = pendingTransfer();
    const networkKey = activityNetworkKey(firstNetwork);
    const rpc = { getTransactionHistory: async () => { throw new Error("Offline"); } };
    const storage = jest.mocked(AsyncStorage.getItem);
    storage.mockResolvedValue(JSON.stringify({ [networkKey]: [localTx] }));
    try {
      mockUseWallet.mockReturnValue({
        state: firstNetwork,
        rpc,
        activityRefreshRequest: { networkKey, localTx },
      });
      const screen = await render(<ActivityScreen />);
      await fireEvent.press(await screen.findByText(/Pending/));

      const recovered = { ...localTx, local_status: "finalized", success: true };
      storage.mockResolvedValue(JSON.stringify({ [networkKey]: [recovered] }));
      mockUseWallet.mockReturnValue({
        state: firstNetwork,
        rpc,
        activityRefreshRequest: { networkKey },
      });
      await screen.rerender(<ActivityScreen />);
      expect(await screen.findByText("Finalized")).toBeTruthy();
      expect(screen.queryByText("Pending")).toBeNull();
    } finally {
      storage.mockResolvedValue(null);
    }
  });

  it("shows a broadcast awaiting admission as pending in both activity views", async () => {
    const tx = makeLocalActivityTx({
      txHash: "TX-1",
      sender: "sender",
      contract: "con_first",
      function: "record",
      kwargs: {},
      admission: "unknown",
      finalized: false,
    });
    mockUseWallet.mockReturnValue({
      state: firstNetwork,
      rpc: { getTransactionHistory: async () => [] },
      activityRefreshRequest: {
        networkKey: activityNetworkKey(firstNetwork),
        localTx: tx,
      },
    });
    const screen = await render(<ActivityScreen />);

    await waitFor(() => expect(screen.getByText(/Pending/)).toBeTruthy());
    await fireEvent.press(screen.getByText("con_first.record"));

    expect(screen.getAllByText("Pending")).toHaveLength(IN_LIST_AND_DETAIL);
    expect(screen.queryByText(/Failed/)).toBeNull();
  });

  it("shows a local submission only on its original network", async () => {
    const activityRefreshRequest = {
      networkKey: activityNetworkKey(firstNetwork),
      localTx: firstNetworkTx,
    };
    mockUseWallet.mockReturnValue({
      state: firstNetwork,
      rpc: { getTransactionHistory: async () => [] },
      activityRefreshRequest,
    });
    const screen = await render(<ActivityScreen />);
    await waitFor(() => expect(screen.getByText("con_first.record")).toBeTruthy());

    mockUseWallet.mockReturnValue({
      state: secondNetwork,
      rpc: { getTransactionHistory: async () => [secondNetworkTx] },
      activityRefreshRequest,
    });
    await screen.rerender(<ActivityScreen />);

    await waitFor(() => expect(screen.getByText("con_second.record")).toBeTruthy());
    expect(screen.queryByText("con_first.record")).toBeNull();
  });

  it.each(["empty", "unavailable"])("keeps a new payment when an older refresh finishes %s", async (initial) => {
    let finish!: () => void;
    const previous = new Promise<TxHistoryRecord[]>((resolve, reject) => {
      finish = () => initial === "empty" ? resolve([]) : reject(new Error("Offline"));
    });
    const getTransactionHistory = jest.fn(async () => [firstNetworkTx]).mockImplementationOnce(() => previous);
    const wallet = { state: firstNetwork, rpc: { getTransactionHistory } };
    mockUseWallet.mockReturnValue(wallet);
    const screen = await render(<ActivityScreen />);
    await waitFor(() => expect(getTransactionHistory).toHaveBeenCalledTimes(1));

    mockUseWallet.mockReturnValue({
      ...wallet,
      activityRefreshRequest: { networkKey: activityNetworkKey(firstNetwork), localTx: pendingTransfer() },
    });
    await screen.rerender(<ActivityScreen />);
    await waitFor(() => expect(getTransactionHistory).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("con_first.record")).toBeTruthy();
    await act(async () => finish());

    expect(screen.getByText("con_first.record")).toBeTruthy();
    expect(screen.queryByText("Activity is unavailable on this network.")).toBeNull();
  });

  it("does not request activity without an address", async () => {
    const getTransactionHistory = jest.fn();
    mockUseWallet.mockReturnValue({ state: { ...firstNetwork, publicKey: undefined }, rpc: { getTransactionHistory } });
    const screen = await render(<ActivityScreen />);
    expect(await screen.findByText("Nothing here yet")).toBeTruthy();
    expect(getTransactionHistory).not.toHaveBeenCalled();
  });

  it("reads history once when opening with a refresh request and lets the user retry offline", async () => {
    const getTransactionHistory = jest.fn(async () => [firstNetworkTx]).mockRejectedValueOnce(new Error("Offline"));
    mockUseWallet.mockReturnValue({
      state: firstNetwork,
      rpc: { getTransactionHistory },
      activityRefreshRequest: { networkKey: activityNetworkKey(firstNetwork) },
    });
    const screen = await render(<ActivityScreen />);
    expect(await screen.findByText("Activity is unavailable on this network.")).toBeTruthy();
    expect(getTransactionHistory).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText("Retry"));
    expect(await screen.findByText("con_first.record")).toBeTruthy();
  });

  it("ignores history fetched for the previous network", async () => {
    let resolveHistory!: (txs: TxHistoryRecord[]) => void;
    const oldHistory = new Promise<TxHistoryRecord[]>((resolve) => {
      resolveHistory = resolve;
    });
    const getOldHistory = jest.fn(() => oldHistory);
    mockUseWallet.mockReturnValue({
      state: firstNetwork,
      rpc: { getTransactionHistory: getOldHistory },
      activityRefreshRequest: null,
    });
    const screen = await render(<ActivityScreen />);
    await waitFor(() => expect(getOldHistory).toHaveBeenCalled());

    mockUseWallet.mockReturnValue({
      state: secondNetwork,
      rpc: { getTransactionHistory: async () => [secondNetworkTx] },
      activityRefreshRequest: null,
    });
    await screen.rerender(<ActivityScreen />);
    await waitFor(() => expect(screen.getByText("con_second.record")).toBeTruthy());
    await act(async () => resolveHistory([firstNetworkTx]));

    expect(screen.getByText("con_second.record")).toBeTruthy();
    expect(screen.queryByText("con_first.record")).toBeNull();
  });
});
