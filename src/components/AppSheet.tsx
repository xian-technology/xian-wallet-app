import React, { useRef, useState } from "react";
import { View } from "react-native";
import { APPS_TEXT, appRuleText, type ConnectedApp } from "@xian-tech/client";

import { dayName, timeOfDay } from "../lib/activity-view";
import { openExternal } from "../lib/external-link";
import { removeTrustedDappPolicy } from "../lib/storage";
import { useTask } from "../lib/use-task";
import { useWallet, type WalletState } from "../lib/wallet-context";
import type { SessionConnection } from "../lib/walletconnect-apps";
import { AppIcon } from "./AppIcon";
import { Banner } from "./Banner";
import { Button } from "./Button";
import { Group, Row, RowIcon } from "./Row";
import { Sheet } from "./Sheet";

export type SessionApp = ConnectedApp<SessionConnection>;

const when = (time: number): string => new Date(time).toLocaleString();

interface AppSheetProps {
  /** The app, or none while the sheet is closed. */
  app: SessionApp | undefined;
  onClose: () => void;
  onDisconnect: (app: SessionApp) => Promise<void>;
}

/** What a connected app may do, and the way to end it. */
export function AppSheet({ app, onClose, onDisconnect }: AppSheetProps) {
  // The sheet keeps its words while it goes away.
  const last = useRef(app);
  if (app) last.current = app;
  const shown = last.current;
  return (
    <Sheet visible={app !== undefined} title={shown?.name ?? ""} note={shown && shown.host !== shown.name ? shown.host : undefined} lead={shown && <AppIcon {...shown} />} onClose={onClose}>
      {shown && <AppRights key={shown.connection.id} app={shown} onClose={onClose} onDisconnect={onDisconnect} />}
    </Sheet>
  );
}

function AppRights({ app, onClose, onDisconnect }: AppSheetProps & { app: SessionApp }) {
  const { state, refresh } = useWallet();
  const [problem, setProblem] = useState<string | null>(null);
  const { busy, run } = useTask(setProblem);
  const ending = useTask(setProblem);
  const { connectedAt, origin } = app.connection;
  const rules = state.trustedDappPolicies.filter((policy) => policy.origin === origin);
  const { url } = app;
  return (
    <>
      <Group title={APPS_TEXT.mayDo}>
        <Row icon="eye" title={APPS_TEXT.seesAddress} note={connectedAt === undefined ? undefined : `Connected: ${dayName(connectedAt)}, ${timeOfDay(connectedAt)}`} />
        <Row icon="edit-2" title={APPS_TEXT.asksToSign} note={rules.length > 0 ? APPS_TEXT.asksExcept : APPS_TEXT.asksAlways} noteLines={2} />
        {rules.map((rule) => <Rule key={rule.id} rule={rule} accounts={state.accounts} busy={busy} onRevoke={() => void run(() => removeTrustedDappPolicy(rule.id).then(refresh))} />)}
      </Group>
      {problem && <Banner tone="danger">{problem}</Banner>}
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Button title={APPS_TEXT.disconnect} variant="secondary" style={{ flex: 1 }} loading={ending.busy} disabled={busy} onPress={() => void ending.run(() => onDisconnect(app))} />
        {url && <Button title={APPS_TEXT.open} style={{ flex: 1 }} onPress={() => void run(() => openExternal(url)).then((opened) => { if (opened) onClose(); })} />}
      </View>
    </>
  );
}

function Rule({ rule, accounts, busy, onRevoke }: { rule: WalletState["trustedDappPolicies"][number]; accounts: WalletState["accounts"]; busy: boolean; onRevoke: () => void }) {
  const { title, note, broad } = appRuleText(rule, when, accounts);
  return (
    <Row
      title={title}
      titleLines={3}
      note={note}
      noteLines={5}
      lead={<RowIcon name={broad ? "alert-triangle" : "shield"} tone={broad ? "warning" : "ink2"} />}
      end={<Button title={APPS_TEXT.revoke} variant="secondary" small disabled={busy} onPress={onRevoke} />}
    />
  );
}
