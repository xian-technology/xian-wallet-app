import React from "react";
import { Linking } from "react-native";
import { KEY_CHANGE_TEXT } from "@xian-tech/client";
import { Banner } from "../../components/Banner";
import { Button } from "../../components/Button";
import { KeyedAccount, KeysSent, NewKeys, OpenChangedKeys, type NewKeysWay } from "../../components/NewKeys";
import { Screen, Working } from "../../components/Screen";
import { Txt } from "../../components/Txt";
import { useKeyChange } from "../../lib/use-upgrade";
import { useWallet } from "../../lib/wallet-context";
import type { RootStackScreenProps } from "../../navigation/types";

const GUIDE_URL = "https://docs.xian.technology/concepts/create-account#if-somebody-saw-your-words";
const WORDS: NewKeysWay["words"] = {
  why: KEY_CHANGE_TEXT.advice,
  lead: KEY_CHANGE_TEXT.advice,
  afterwards: "your recovery phrase no longer opens it",
  final: "Afterwards your recovery phrase can do nothing with this account.",
  hurry: "Whoever has your recovery phrase could do this before you, and the account would be theirs. So don’t wait.",
  title: "Change the keys",
  button: "Change keys"
};
const guide = <Button title="How to move to a new wallet" variant="secondary" onPress={() => void Linking.openURL(GUIDE_URL)} />;

/** For somebody whose recovery phrase another person may know: other keys for the account in use. */
export function ChangeKeysScreen({ navigation }: RootStackScreenProps<"ChangeKeys">) {
  const { state, controller, checkUpgrade } = useWallet();
  const { change, checkChange } = useKeyChange({ controller: controller!, account: state.publicKey ?? "", address: state.publicKey, watching: true });
  // The other pages have to know as well whether the account can send.
  const look = async () => {
    await checkChange();
    await checkUpgrade().catch(() => null);
  };
  if (!change) return <Working label="Checking your account…" />;
  switch (change.state) {
    case "open":
      return (
        <NewKeys
          open={change}
          way={{
            words: WORDS,
            makeFile: (password) => controller!.saveKeyChangeBackup(password),
            checkFile: (file, password) => controller!.confirmKeyChange(file, password),
            send: (cost) => controller!.sendKeyChange(cost),
            look
          }}
        >
          <Banner tone="warning">{KEY_CHANGE_TEXT.others}</Banner>
          {guide}
        </NewKeys>
      );
    case "sent":
      return <KeysSent />;
    case "replaced":
      return <OpenChangedKeys publicKey={change.publicKey} look={look} />;
    case "unused":
      return (
        <Screen footer={guide}>
          <Txt kind="heading">There is nothing to change yet</Txt>
          <Txt tone="muted">{KEY_CHANGE_TEXT.unused}</Txt>
          <KeyedAccount publicKey={change.publicKey} />
        </Screen>
      );
    case "changed":
    case "not_from_phrase":
      return (
        <Screen footer={<Button title="Hybrid account keys" variant="secondary" onPress={() => navigation.navigate("HybridKeys")} />}>
          <Txt kind="heading">{change.state === "changed" ? "This account has other keys" : "Not from your recovery phrase"}</Txt>
          <Txt tone="muted">{change.state === "changed" ? KEY_CHANGE_TEXT.changed : KEY_CHANGE_TEXT.notFromPhrase}</Txt>
          <KeyedAccount publicKey={change.publicKey} />
          {change.state === "changed" && <Banner tone="muted">{KEY_CHANGE_TEXT.others}</Banner>}
          <Txt kind="note" tone="muted">With the backup file of an account you change its keys under Hybrid account keys.</Txt>
        </Screen>
      );
  }
}
