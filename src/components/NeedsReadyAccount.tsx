import React from "react";
import { useNavigation } from "@react-navigation/native";
import { upgradeNotice } from "@xian-tech/client";
import { useWallet } from "../lib/wallet-context";
import { Empty } from "./Banner";
import { MissingAddress } from "./MissingAddress";
import { Button } from "./Button";
import { Screen } from "./Screen";

/** A page whose purpose the account can't serve now says why, and the one way on. */
export function needsReadyAccount<P extends object>(Page: React.ComponentType<P>): React.ComponentType<P> {
  return function NeedsReadyAccount(props: P) {
    const { upgrade, state } = useWallet();
    const navigation = useNavigation();
    if (state.missingAddress) return <Screen><MissingAddress text={state.missingAddress} /></Screen>;
    const notice = upgrade && upgradeNotice(upgrade);
    if (!notice) return <Page {...props} />;
    return (
      <Screen footer={upgrade.state === "open" && <Button title="Protect your account" onPress={() => navigation.navigate("Protect")} />}>
        <Empty icon="shield" title={notice.title}>{notice.text}</Empty>
      </Screen>
    );
  };
}
