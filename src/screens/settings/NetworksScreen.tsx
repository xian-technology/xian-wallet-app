import React, { useState } from "react";
import { useWindowDimensions, View } from "react-native";
import { ConfirmDialog } from "../../components/AppDialog";
import { Banner } from "../../components/Banner";
import { Button, IconButton } from "../../components/Button";
import { Card } from "../../components/Card";
import { CODE_INPUT, Input } from "../../components/Input";
import { EMPTY_NETWORK, NetworkFields, networkFromDraft } from "../../components/NetworkFields";
import { Group, Row, ToggleRow } from "../../components/Row";
import { Screen } from "../../components/Screen";
import { Txt } from "../../components/Txt";
import { putNetwork, removeNetwork, selectNetwork, type NetworkPreset } from "../../lib/network-presets";
import { assertRpcTransportAllowed, expectedChainId } from "../../lib/network-security";
import { updateWalletState } from "../../lib/storage";
import { useTask } from "../../lib/use-task";
import { useWallet } from "../../lib/wallet-context";
import type { RootStackScreenProps } from "../../navigation/types";

function NetworkDetail({ label, value }: { label: string; value?: string }) {
  const { fontScale } = useWindowDimensions();
  return (
    <View style={{ flexDirection: "row", gap: 16, paddingVertical: 2 }}>
      <Txt kind="note" tone="muted" style={{ width: 76 * fontScale, maxWidth: "45%" }}>{label}</Txt>
      <Txt kind={value === undefined ? "label" : "mono"} style={{ flex: 1, minWidth: 0 }}>{value ?? "Not set"}</Txt>
    </View>
  );
}

export function NetworksScreen({ navigation }: RootStackScreenProps<"Networks">) {
  const { state, refresh } = useWallet();
  const { busy, run } = useTask();
  const active = state.networkPresets.find((preset) => preset.id === state.activeNetworkId);

  const use = (preset: NetworkPreset) =>
    run(async () => {
      await updateWalletState((wallet) => {
        const stored = wallet.networkPresets.find(({ id }) => id === preset.id);
        return stored ? selectNetwork(wallet, stored) : wallet;
      });
      await refresh();
    }, `Switched to ${preset.name}.`);

  return (
    <Screen>
      <Group>
        {state.networkPresets.map((preset) => (
          <Row
            key={preset.id}
            title={preset.name}
            note={preset.rpcUrl}
            noteMono
            icon="server"
            attention={!preset.chainId?.trim() ? "Set chain ID" : preset.allowInsecureHttp ? "HTTP" : undefined}
            disabled={busy}
            selected={preset.id === state.activeNetworkId}
            onPress={() => {
              if (preset.id !== state.activeNetworkId) void use(preset);
            }}
            actions={<IconButton icon="edit-2" label={`Edit ${preset.name}`} onPress={() => navigation.navigate("NetworkForm", { id: preset.id })} />}
          />
        ))}
      </Group>
      <Group>
        <Row title="Add network" icon="plus" onPress={() => navigation.navigate("NetworkForm")} />
      </Group>
      {active && (
        <Card title="Current network">
          <NetworkDetail label="RPC URL" value={active.rpcUrl} />
          <NetworkDetail label="Chain ID" value={active.chainId || "Edit to confirm before signing"} />
          <NetworkDetail label="Dashboard" value={active.dashboardUrl} />
        </Card>
      )}
    </Screen>
  );
}

export function NetworkFormScreen({ navigation, route }: RootStackScreenProps<"NetworkForm">) {
  const { state, refresh } = useWallet();
  const { busy, run } = useTask();
  const preset = state.networkPresets.find(({ id }) => id === route.params?.id);
  const isActive = preset !== undefined && preset.id === state.activeNetworkId;
  const [draft, setDraft] = useState({ ...EMPTY_NETWORK, ...preset });
  const [dollarToken, setDollarToken] = useState(preset?.dollarToken ?? "");
  const [useNow, setUseNow] = useState(preset === undefined);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const save = async () => {
    const network = { id: preset?.id ?? `custom-${Date.now()}`, ...networkFromDraft(draft), dollarToken: dollarToken.trim() || undefined };
    try {
      if (!network.name || !network.rpcUrl) throw new Error("A network needs a name and an RPC URL.");
      assertRpcTransportAllowed(network.rpcUrl, draft.allowInsecureHttp);
      expectedChainId(network.chainId);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Check the network settings.");
      return;
    }
    setError(null);
    const saved = await run(async () => {
      await updateWalletState((wallet) => {
        const next = putNetwork(wallet, network);
        return useNow ? selectNetwork(next, network) : next;
      });
      await refresh();
    }, "Network saved.");
    if (saved) navigation.goBack();
  };

  const remove = async () => {
    if (!preset) return;
    const removed = await run(async () => {
      await updateWalletState((wallet) => removeNetwork(wallet, preset.id));
      await refresh();
    }, "Network removed.");
    if (removed) navigation.goBack();
  };

  return (
    <Screen
      footer={
        <>
          {error && <Banner tone="danger">{error}</Banner>}
          <Button title="Save" loading={busy} onPress={() => void save()} />
        </>
      }
    >
      <NetworkFields draft={draft} onChange={(fields) => setDraft({ ...draft, ...fields })} />
      <View style={{ gap: 7 }}>
        <Input {...CODE_INPUT} mono label="Dollar token" value={dollarToken} onChangeText={setDollarToken} placeholder="Optional, e.g. con_usd" />
        <Txt kind="note" tone="muted">
          The contract of a token worth one US dollar. Its DEX pool with XIAN gives the price of your balance, so only use a token you trust.
        </Txt>
      </View>
      {!isActive && (
        <Group>
          <ToggleRow title="Use this network now" on={useNow} onToggle={() => setUseNow(!useNow)} />
        </Group>
      )}
      {preset && !preset.builtin && <Button title="Delete network" variant="ghost" icon="trash-2" onPress={() => setDeleting(true)} />}
      <ConfirmDialog
        visible={deleting}
        title={`Delete ${preset?.name ?? "network"}?`}
        message="Only this entry is deleted. Your accounts and funds are not affected."
        confirmTitle="Delete"
        loading={busy}
        onCancel={() => setDeleting(false)}
        onConfirm={() => void remove()}
      />
    </Screen>
  );
}
