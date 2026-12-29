import React from "react";
import { useNavigation } from "@react-navigation/native";
import { upgradeNotice } from "@xian-tech/client";
import { useWallet } from "../lib/wallet-context";
import type { WalletUpgrade } from "../lib/wallet-controller";
import { Empty } from "./Banner";
import { MissingAddress } from "./MissingAddress";
import { Button } from "./Button";
import { Screen } from "./Screen";

/** What leads to the page with the next step of an account, or null if its holder can only wait. */
export function wayOn(upgrade: WalletUpgrade | null): string | null {
  switch (upgrade?.state) {
    case "open": return "Protect your account";
    case "replaced":
    case "elsewhere": return "Open the backup file";
    default: return null;
  }
}

/** A page whose purpose the account can't serve now says why, and the one way on. */
export function needsReadyAccount<P extends object>(Page: React.ComponentType<P>): React.ComponentType<P> {
  return function NeedsReadyAccount(props: P) {
    const { upgrade, state } = useWallet();
    const navigation = useNavigation();
    if (state.missingAddress) return <Screen><MissingAddress text={state.missingAddress} /></Screen>;
    const notice = upgrade && upgradeNotice(upgrade);
    if (!notice) return <Page {...props} />;
    const button = wayOn(upgrade);
    return (
      <Screen footer={button && <Button title={button} onPress={() => navigation.navigate("Protect")} />}>
        <Empty icon="shield" title={notice.title}>{notice.text}</Empty>
      </Screen>
    );
  };
}
