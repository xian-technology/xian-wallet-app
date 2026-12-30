import React, { useEffect, useMemo, useState } from "react";
import { Platform } from "react-native";
import { APPS_TEXT, SHOWN_CONNECTED_APPS, appsOverview, type ListedApp } from "@xian-tech/client";

import { ConfirmDialog } from "../components/AppDialog";
import { AppIcon } from "../components/AppIcon";
import { AppSheet, type SessionApp } from "../components/AppSheet";
import { Banner, Empty } from "../components/Banner";
import { Button, IconButton, TextButton } from "../components/Button";
import { Group, Row } from "../components/Row";
import { ScanSheet } from "../components/ScanSheet";
import { Screen } from "../components/Screen";
import { dayName, timeOfDay } from "../lib/activity-view";
import { openExternal } from "../lib/external-link";
import { useTask } from "../lib/use-task";
import { useWalletConnect } from "../lib/use-walletconnect";
import { useWallet } from "../lib/wallet-context";
import { disconnectWalletConnectSession } from "../lib/walletconnect";
import { sessionConnections } from "../lib/walletconnect-apps";
import type { HomeTabScreenProps } from "../navigation/types";

/** Where the app is. Several connections of one site are told apart by their time. */
function connectedNote(app: SessionApp, all: SessionApp[]): string | undefined {
  const { connectedAt } = app.connection;
  const several = all.filter(({ host }) => host === app.host).length > 1;
  if (several && connectedAt !== undefined) return `${app.host} · ${dayName(connectedAt)}, ${timeOfDay(connectedAt)}`;
  return app.host === app.name ? undefined : app.host;
}

export function AppsScreen({ navigation }: HomeTabScreenProps<"Apps">) {
  const { state, refresh, showToast } = useWallet();
  const [{ configured, sessions }, syncSessions] = useWalletConnect();
  const { busy, run } = useTask();
  const [scanning, setScanning] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [managed, setManaged] = useState<string | null>(null);
  const [endingAll, setEndingAll] = useState(false);
  const { connected, apps, developers, empty } = useMemo(
    () => appsOverview({ chainId: state.knownChainId, connections: sessionConnections(sessions) }),
    [state.knownChainId, sessions]
  );

  useEffect(() => navigation.setOptions({
    headerRight: configured ? () => <Button title={Platform.OS === "web" ? "Connect" : "Scan code"} icon="maximize" variant="secondary" small onPress={() => setScanning(true)} /> : undefined,
    headerRightContainerStyle: { paddingRight: 16 }
  }), [navigation, configured]);

  const open = (url: string) => void run(() => openExternal(url));
  const disconnect = async ({ connection, name }: SessionApp) => {
    await disconnectWalletConnectSession(connection.id);
    await refresh();
    syncSessions();
    setManaged(null);
    showToast(APPS_TEXT.disconnected(name), "success");
  };
  const disconnectAll = async () => {
    const ended = await Promise.allSettled(connected.map(({ connection }) => disconnectWalletConnectSession(connection.id)));
    await refresh();
    syncSessions();
    const failed = ended.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
  };

  const connectedRow = (app: SessionApp) => (
    <Row
      key={app.connection.id}
      title={app.name}
      note={connectedNote(app, connected)}
      noteLines={2}
      lead={<AppIcon {...app} />}
      onPress={app.url === undefined ? undefined : () => open(app.url!)}
      actions={<IconButton icon="more-horizontal" label={APPS_TEXT.manage(app.name)} onPress={() => setManaged(app.connection.id)} />}
    />
  );
  const listedRow = (app: ListedApp) => (
    <Row key={app.id} title={app.name} note={app.about} noteLines={2} lead={<AppIcon icon={app.icon} letter="" host={app.url} />} leads="out" onPress={() => open(app.url)} />
  );
  return (
    <Screen>
      {!configured && <Banner tone="warning">This build cannot connect to apps: it was made without a WalletConnect project ID.</Banner>}

      <Group
        title={APPS_TEXT.connected}
        end={connected.length > SHOWN_CONNECTED_APPS && (
          <TextButton title={showAll ? APPS_TEXT.showFewer : APPS_TEXT.showAll(connected.length)} onPress={() => setShowAll(!showAll)} />
        )}
      >
        {(showAll ? connected : connected.slice(0, SHOWN_CONNECTED_APPS)).map(connectedRow)}
      </Group>
      <Group title={APPS_TEXT.apps}>{apps.map(listedRow)}</Group>
      <Group title={APPS_TEXT.developers}>{developers.map(listedRow)}</Group>
      {empty && <Empty icon="grid" title={empty.title}>{empty.note}</Empty>}
      {connected.length > 1 && <Button title={APPS_TEXT.disconnectAll} variant="ghost" onPress={() => setEndingAll(true)} />}

      <AppSheet app={connected.find(({ connection }) => connection.id === managed)} onClose={() => setManaged(null)} onDisconnect={disconnect} />
      <ScanSheet
        visible={scanning}
        onClose={() => setScanning(false)}
        onPaired={() => {
          setScanning(false);
          syncSessions();
          showToast("Pairing started.", "success");
        }}
      />
      <ConfirmDialog
        visible={endingAll}
        title={APPS_TEXT.disconnectAllTitle}
        message={APPS_TEXT.disconnectAllNote}
        confirmTitle={APPS_TEXT.disconnectAll}
        loading={busy}
        onCancel={() => setEndingAll(false)}
        onConfirm={() => void run(disconnectAll, APPS_TEXT.disconnectedAll).then(() => setEndingAll(false))}
      />
    </Screen>
  );
}
