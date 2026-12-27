import React from "react";
import { useNavigation } from "@react-navigation/native";
import { upgradeNotice } from "@xian-tech/client";
import { useWallet } from "../lib/wallet-context";
import { Empty } from "./Banner";
import { Button } from "./Button";
import { Screen } from "./Screen";

/** A page whose purpose needs the new keys: an old account finds out why it is closed, and the one way on. */
export function needsNewKeys<P extends object>(Page: React.ComponentType<P>): React.ComponentType<P> {
  return function NeedsNewKeys(props: P) {
    const { upgrade } = useWallet();
    const navigation = useNavigation();
    const notice = upgrade && upgradeNotice(upgrade);
    if (!notice) return <Page {...props} />;
    return (
      <Screen footer={upgrade.state === "open" && <Button title="Protect your account" onPress={() => navigation.navigate("Protect")} />}>
        <Empty icon="shield" title={notice.title}>{notice.text}</Empty>
      </Screen>
    );
  };
}
