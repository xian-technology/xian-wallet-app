import React, { useEffect, useState } from "react";
import { View } from "react-native";
import { ACCOUNT_TEXT, upgradeNotice } from "@xian-tech/client";
import { Banner, Empty } from "../components/Banner";
import { Button } from "../components/Button";
import { wayOn } from "../components/NeedsReadyAccount";
import { EMPTY_NETWORK, NetworkFields, networkFromDraft } from "../components/NetworkFields";
import { Screen, Working } from "../components/Screen";
import { StepPage } from "../components/StepPage";
import { assertRpcTransportAllowed, expectedChainId } from "../lib/network-security";
import { putNetwork, selectNetwork } from "../lib/network-presets";
import { updateWalletState } from "../lib/storage";
import { useTask } from "../lib/use-task";
import type { NetworkStatus } from "../lib/use-network-status";
import { useWallet } from "../lib/wallet-context";
import type { RootStackScreenProps } from "../navigation/types";

/** Without an answer about the account the wallet opens anyway. Its home page says what is missing as soon as it is known. */
const ANSWER_WITHIN_MS = 10_000;

/** After the setup: to a network that answers, and to what a restored account needs before it can send. */
export function GuideScreen({ navigation }: RootStackScreenProps<"Guide">) {
  const { state, prefs, networkStatus, upgrade, updatePrefs, showToast } = useWallet();
  const [asks, setAsks] = useState(false);
  const ready = networkStatus === "ready";
  const notice = prefs.afterSetup === "restored" && upgrade ? upgradeNotice(upgrade) : null;
  const done = ready && (prefs.afterSetup !== "restored" || state.missingAddress === ACCOUNT_TEXT.none || (upgrade !== null && !notice));

  const leaveFor = (page?: "Protect" | "OpenAccount") => {
    const routes = [{ name: "Main" as const }, ...(page ? [{ name: page }] : [])];
    navigation.reset({ index: routes.length - 1, routes });
    void updatePrefs({ afterSetup: null });
  };

  useEffect(() => {
    if (networkStatus === "unreachable" || networkStatus === "mismatch") setAsks(true);
    if (!ready || !asks) return;
    setAsks(false);
    showToast("Connected.", "success");
  }, [asks, networkStatus, ready, showToast]);
  useEffect(() => {
    if (done) leaveFor(prefs.accountFileWaits ? "OpenAccount" : undefined);
  }, [done]);
  useEffect(() => {
    if (!ready || done || notice) return;
    const timer = setTimeout(leaveFor, ANSWER_WITHIN_MS);
    return () => clearTimeout(timer);
  }, [ready, done, notice === null]);

  if (asks) return <Connect status={networkStatus} onLater={() => leaveFor()} />;
  if (!ready || !notice) return <Working label={ready ? "Looking for your account…" : "Looking for the network…"} />;
  const button = wayOn(upgrade);
  return (
    <Screen
      footer={
        <>
          {button && <Button title={button} onPress={() => leaveFor("Protect")} />}
          <Button title={button ? "Later" : "Go on"} variant={button ? "ghost" : "primary"} onPress={() => leaveFor()} />
        </>
      }
    >
      <View style={{ flex: 1, justifyContent: "center" }}><Empty icon="shield" title={notice.title}>{notice.text}</Empty></View>
    </Screen>
  );
}

const NO_ANSWER: Partial<Record<NetworkStatus, string>> = {
  unreachable: "No answer from this address. Check it and try again.",
  mismatch: "This node belongs to another network than the chain ID says."
};

/** What a network is called that got no name. */
const nodeName = (rpcUrl: string) => new URL(rpcUrl).hostname;

/** A wallet works without a network, so this can wait. */
function Connect({ status, onLater }: { status: NetworkStatus; onLater: () => void }) {
  const { state, refresh } = useWallet();
  // The one that was tried last, also before the app was closed.
  const own = state.networkPresets.find(({ id, builtin }) => id === state.activeNetworkId && !builtin);
  const [draft, setDraft] = useState({ ...EMPTY_NETWORK, ...own, ...(own?.name === (own && nodeName(own.rpcUrl)) && { name: "" }) });
  const [problem, setProblem] = useState<string | null>(null);
  const { busy, run } = useTask(setProblem);
  const waits = busy || status === "checking";
  const error = problem ?? (own && !waits ? NO_ANSWER[status] : undefined);

  const connect = () => run(async () => {
    setProblem(null);
    const network = { id: own?.id ?? `custom-${Date.now()}`, ...networkFromDraft(draft) };
    assertRpcTransportAllowed(network.rpcUrl, network.allowInsecureHttp);
    expectedChainId(network.chainId);
    network.name ||= nodeName(network.rpcUrl);
    await updateWalletState((wallet) => selectNetwork(putNetwork(wallet, network), network));
    await refresh();
  });

  return (
    <StepPage
      title="Connect to a network"
      lead="Your wallet is ready, but no network answers yet. Ask the network operator for a node address and the expected chain ID."
      footer={
        <>
          {error && <Banner tone="danger">{error}</Banner>}
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button title="Later" variant="secondary" style={{ flex: 1 }} onPress={onLater} />
            <Button title="Connect" loading={waits} style={{ flex: 1 }} onPress={() => void connect()} />
          </View>
        </>
      }
    >
      <NetworkFields folded draft={draft} onChange={setDraft} />
    </StepPage>
  );
}
