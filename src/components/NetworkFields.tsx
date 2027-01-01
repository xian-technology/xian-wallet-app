import React from "react";
import type { NetworkPreset } from "../lib/network-presets";
import { Disclosure } from "./Disclosure";
import { CODE_INPUT, Input } from "./Input";
import { Group, ToggleRow } from "./Row";

export interface NetworkDraft {
  name: string;
  rpcUrl: string;
  chainId: string;
  dashboardUrl: string;
  allowInsecureHttp: boolean;
}

export const EMPTY_NETWORK: NetworkDraft = { name: "", rpcUrl: "", chainId: "", dashboardUrl: "", allowInsecureHttp: false };

/** What is left empty is not set. */
export function networkFromDraft(draft: NetworkDraft): Omit<NetworkPreset, "id"> {
  return {
    name: draft.name.trim(),
    rpcUrl: draft.rpcUrl.trim(),
    chainId: draft.chainId?.trim() || undefined,
    dashboardUrl: draft.dashboardUrl?.trim() || undefined,
    allowInsecureHttp: draft.allowInsecureHttp
  };
}

/** Show the two details needed for signing even when optional settings are folded. */
export function NetworkFields({ draft, onChange, folded }: { draft: NetworkDraft; onChange: (draft: NetworkDraft) => void; folded?: boolean }) {
  const change = (field: keyof NetworkDraft) => (value: string) => onChange({ ...draft, [field]: value });
  const name = <Input label="Name" value={draft.name} onChangeText={change("name")} placeholder="e.g. Local node" />;
  const address = (
    <Input {...CODE_INPUT} mono label={folded ? "Node address" : "RPC URL"} value={draft.rpcUrl} onChangeText={change("rpcUrl")} placeholder="https://…" keyboardType="url" />
  );
  const chain = <Input {...CODE_INPUT} mono label="Chain ID" value={draft.chainId} onChangeText={change("chainId")} placeholder="Required, e.g. xian-local-1" />;
  const rest = (
    <>
      <Input {...CODE_INPUT} mono label="Dashboard URL" value={draft.dashboardUrl} onChangeText={change("dashboardUrl")} placeholder="Optional, for the block explorer" keyboardType="url" />
      <Group>
        <ToggleRow
          title="Allow HTTP data transfers"
          note="Only for local or private nodes you trust"
          on={draft.allowInsecureHttp}
          onToggle={() => onChange({ ...draft, allowInsecureHttp: !draft.allowInsecureHttp })}
        />
      </Group>
    </>
  );
  return folded ? <>{address}{chain}<Disclosure title="More settings">{name}{rest}</Disclosure></> : <>{name}{address}{chain}{rest}</>;
}
