import React, { useCallback, useEffect, useRef, useState } from "react";
import { useFocusEffect } from "@react-navigation/native";
import { Banner, Empty, Pill, Statement, type Tone } from "../components/Banner";
import { Button } from "../components/Button";
import { Card, Fact } from "../components/Card";
import { Group, Row, RowIcon } from "../components/Row";
import { Screen, Working } from "../components/Screen";
import { Sheet } from "../components/Sheet";
import {
  activityFacts,
  activityReceipt,
  activityStatus,
  activitySubtitle,
  activityTime,
  failureMessage,
  groupByDay,
  isLocalUnindexed,
  otherArguments,
  timeOfDay,
  type ActivityStatus
} from "../lib/activity-view";
import { openExternal } from "../lib/external-link";
import {
  activityNetworkKey,
  findActivityTx,
  loadLocalActivityTxs,
  mergeActivityTxs,
  reconcileActivityTx,
} from "../lib/local-activity";
import type { TxHistoryRecord } from "../lib/rpc-client";
import { classifyTx } from "../lib/tx-classify";
import { useTask } from "../lib/use-task";
import { useWallet, type ActivityRefreshRequest, type WalletContextValue } from "../lib/wallet-context";
import { useColors } from "../theme";

const STATUS_TONES: Record<ActivityStatus, Tone> = {
  Pending: "warning",
  Accepted: "warning",
  Finalized: "ok",
  Success: "ok",
  Failed: "danger"
};

function StatusPill({ tx }: { tx: TxHistoryRecord }) {
  const status = activityStatus(tx);
  return <Pill tone={STATUS_TONES[status]}>{status}</Pill>;
}

function ActivityRow({ tx, onPress }: { tx: TxHistoryRecord; onPress: () => void }) {
  const { label, icon } = classifyTx(tx);
  const time = activityTime(tx);
  return (
    <Row
      title={label}
      note={tx.chainUnknown ? `Chain unknown · ${activitySubtitle(tx)}` : activitySubtitle(tx)}
      icon={icon}
      value={time === null ? undefined : timeOfDay(time)}
      // Only what is not simply done gets a mark in the list.
      end={STATUS_TONES[activityStatus(tx)] === "ok" ? undefined : <StatusPill tx={tx} />}
      onPress={onPress}
    />
  );
}

function TxDetail({ tx, explorer }: { tx: TxHistoryRecord; explorer: string | undefined }) {
  const { label, icon } = classifyTx(tx);
  const [problem, setProblem] = useState<string | null>(null);
  const { busy, run } = useTask(setProblem);
  const failure = failureMessage(tx);
  const facts = activityFacts(tx);
  const others = otherArguments(tx);
  return (
    <>
      <Statement lead={<RowIcon name={icon} />} title={label}><StatusPill tx={tx} /></Statement>
      {tx.chainUnknown && <Banner tone="warning">This older entry has no saved chain ID.</Banner>}
      {failure && <Banner tone="danger">{failure}</Banner>}
      {facts.length > 0 && <Card>{facts.map((fact) => <Fact key={fact.label} {...fact} value={fact.value!} />)}</Card>}
      {others.length > 0 && <Card title="Other arguments">{others.map((fact) => <Fact key={fact.label} {...fact} value={fact.value!} />)}</Card>}
      <Card title="Receipt">{activityReceipt(tx).map((fact) => <Fact key={fact.label} {...fact} value={fact.value!} />)}</Card>
      {problem && <Banner tone="danger">{problem}</Banner>}
      {explorer && !tx.chainUnknown && (
        <Button
          title="View in explorer"
          icon="external-link"
          variant="secondary"
          disabled={busy}
          onPress={() => void run(() => openExternal(`${explorer}/explorer/tx/${encodeURIComponent(tx.tx_hash)}`))}
        />
      )}
    </>
  );
}

export function ActivityScreen() {
  const wallet = useWallet();
  const networkKey = activityNetworkKey(wallet.state);
  const request = wallet.activityRefreshRequest;
  const refresh = wallet.state.publicKey && request?.networkKey === networkKey ? request : null;
  // An account or network change discards the previous view and its in-flight state.
  return <ScopedActivityScreen key={networkKey} wallet={wallet} networkKey={networkKey} refresh={refresh} />;
}

function useActivityHistory(rpc: WalletContextValue["rpc"], address: string | undefined, networkKey: string) {
  const [txs, setTxs] = useState<TxHistoryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadNotice, setLoadNotice] = useState<string | null>(null);
  const latest = useRef(0);

  const fetchTxs = useCallback(async (extraLocalTxs: TxHistoryRecord[] = []): Promise<TxHistoryRecord[]> => {
    const request = ++latest.current;
    if (!address) {
      setLoading(false);
      return [];
    }
    const stored = await loadLocalActivityTxs(networkKey).catch(() => []);
    // Focus and a new submission can request history together. Only the latest
    // request needs a network read or may replace what the user sees.
    if (request !== latest.current) return [];
    const results = await rpc.getTransactionHistory(address, 50, 0).catch(() => null);
    if (request !== latest.current) return [];

    const merged = mergeActivityTxs(results ?? [], [...extraLocalTxs, ...stored]);
    setTxs(merged);
    setLoading(false);
    setLoadError(!results && !merged.length ? "Activity is unavailable on this network." : null);
    setLoadNotice(activityNotice(merged, results !== null));
    // Only indexed history can satisfy a poll for a local submission.
    return results ?? [];
  }, [address, networkKey, rpc]);

  useEffect(() => { void fetchTxs(); }, [fetchTxs]);
  useFocusEffect(useCallback(() => { void fetchTxs(); }, [fetchTxs]));
  return { txs, loading, loadError, loadNotice, fetchTxs };
}

function activityNotice(rows: TxHistoryRecord[], indexed: boolean): string | null {
  if (!indexed) return rows.length ? "This network gives no history. You see only what you sent from this device." : null;
  return rows.some(isLocalUnindexed) ? "The newest entries come from this device until the network lists them." : null;
}

function useActivityPoll(request: ActivityRefreshRequest | null, fetchTxs: ReturnType<typeof useActivityHistory>["fetchTxs"]) {
  useEffect(() => {
    if (!request) return;
    const { localTx } = request;
    if (!localTx) {
      void fetchTxs();
      return;
    }

    let cancelled = false;
    const poll = async () => {
      for (const delay of [0, 750, 2_000, 5_000, 10_000]) {
        if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
        if (cancelled) return;
        const results = await fetchTxs([localTx]);
        if (cancelled || findActivityTx(results, localTx.tx_hash)) return;
      }
    };
    void poll();
    return () => { cancelled = true; };
  }, [request, fetchTxs]);
}

function ScopedActivityScreen({ wallet, networkKey, refresh }: {
  refresh: ActivityRefreshRequest | null;
  wallet: WalletContextValue;
  networkKey: string;
}) {
  const { state, rpc } = wallet;
  const colors = useColors();
  const [refreshing, setRefreshing] = useState(false);
  const [selectedTx, setSelectedTx] = useState<TxHistoryRecord | null>(null);

  const { txs, loading, loadError, loadNotice, fetchTxs } = useActivityHistory(rpc, state.publicKey, networkKey);
  useActivityPoll(refresh, fetchTxs);

  useEffect(() => {
    setSelectedTx(current => reconcileActivityTx(current, txs));
  }, [txs]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await fetchTxs();
    setRefreshing(false);
  };

  if (loading) {
    return <Working />;
  }

  const retry = <Button title="Retry" variant="secondary" small loading={refreshing} onPress={() => void handleRefresh()} />;

  return (
    <Screen
      onRefresh={fetchTxs}
    >
      {loadError && <Banner tone="danger" action={retry}>{loadError}</Banner>}
      {loadNotice && <Banner tone="warning" action={retry}>{loadNotice}</Banner>}
      {txs.length === 0 && !loadError && (
        <Empty icon="clock" title="Nothing here yet">What you send, swap or approve shows up here.</Empty>
      )}
      {groupByDay(txs).map(([day, entries]) => (
        <Group key={day} title={day}>
          {entries.map((tx) => <ActivityRow key={tx.tx_hash} tx={tx} onPress={() => setSelectedTx(tx)} />)}
        </Group>
      ))}
      <Sheet visible={selectedTx !== null} title="Transaction" onClose={() => setSelectedTx(null)}>
        {selectedTx && <TxDetail tx={selectedTx} explorer={state.dashboardUrl?.replace(/\/+$/, "")} />}
      </Sheet>
    </Screen>
  );
}
