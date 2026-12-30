import React, { useState } from "react";
import { KEY_CHANGE_TEXT } from "@xian-tech/client";
import { Banner } from "../../components/Banner";
import { Button } from "../../components/Button";
import type { BackupFile } from "../../components/ChosenFile";
import { KeyedAccount, KeysSent, NewKeys, OpenChangedKeys, type NewKeysWay } from "../../components/NewKeys";
import { Screen, Working } from "../../components/Screen";
import { Txt } from "../../components/Txt";
import { openExternal } from "../../lib/external-link";
import { useTask } from "../../lib/use-task";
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
/** The phrase can't do it, or not anymore: the file from before does. */
const AGAIN: NewKeysWay["words"] = {
  ...WORDS,
  why: KEY_CHANGE_TEXT.fromFile,
  lead: KEY_CHANGE_TEXT.fromFile,
  afterwards: "the backup file from before no longer opens it",
  final: "Afterwards the backup file from before can do nothing with this account.",
  hurry: "Whoever has that file and its password could do this before you, and the account would be theirs. So don’t wait."
};

/** For somebody whose recovery phrase or backup file another person may know: other keys for the account in use. */
export function ChangeKeysScreen({ navigation }: RootStackScreenProps<"ChangeKeys">) {
  const { run } = useTask();
  const guide = <Button title="How to move to a new wallet" variant="secondary" onPress={() => void run(() => openExternal(GUIDE_URL))} />;
  const { state, controller, checkUpgrade } = useWallet();
  const { change, checkChange } = useKeyChange({ controller: controller!, account: state.publicKey ?? "", address: state.publicKey, watching: true });
  // The other pages have to know as well whether the account can send.
  const look = async () => {
    await checkChange();
    await checkUpgrade().catch(() => null);
  };
  const [started, setStarted] = useState(false);
  // The network may be done before the next look, which then finds nothing on its way.
  const [sent, setSent] = useState(false);
  const way = {
    makeFile: (password: string) => controller!.saveKeyChangeBackup(password),
    checkFile: (file: string, password: string) => controller!.confirmKeyChange(file, password),
    send: async (cost: string, old?: BackupFile) => {
      await controller!.sendKeyChange(cost, old && { file: old.contents, password: old.password });
      setSent(true);
      setStarted(false);
    },
    look
  };
  if (!change) return <Working label="Checking your account…" />;
  switch (change.state) {
    case "open":
      return (
        <NewKeys
          open={change}
          way={{ ...way, words: WORDS }}
        >
          <Banner tone="warning">{KEY_CHANGE_TEXT.others}</Banner>
          {guide}
        </NewKeys>
      );
    case "sent":
      return <KeysSent />;
    case "replaced":
      return <OpenChangedKeys state="replaced" publicKey={change.publicKey} look={look} />;
    case "unused":
      return (
        <Screen footer={guide}>
          <Txt kind="heading">There is nothing to change yet</Txt>
          <Txt tone="muted">{KEY_CHANGE_TEXT.unused}</Txt>
          <KeyedAccount publicKey={change.publicKey} />
        </Screen>
      );
    case "not_from_phrase":
      return (
        <Screen>
          <Txt kind="heading">There is nothing to change here</Txt>
          <Txt tone="muted">{KEY_CHANGE_TEXT.notFromPhrase}</Txt>
          <KeyedAccount publicKey={change.publicKey} />
        </Screen>
      );
    case "changed":
    case "from_file": {
      const { again } = change, fromPhrase = change.state === "changed";
      if (started || again.keys !== "none") return <NewKeys open={{ ...change, ...again }} way={{ ...way, words: AGAIN, needsFile: true }} />;
      if (sent) {
        return (
          <Screen footer={<Button title="Done" onPress={() => navigation.popToTop()} />}>
            <Txt kind="heading">Your account has its new keys</Txt>
            <Txt tone="muted">Your wallet uses them from now on.</Txt>
            <KeyedAccount publicKey={change.publicKey} />
            <Banner tone="muted">
              {`Keep the new backup file and its password. ${fromPhrase ? "Your recovery phrase alone and older files don’t" : "The files from before don’t"} open this account anymore.`}
            </Banner>
          </Screen>
        );
      }
      return (
        <Screen footer={<Button title={fromPhrase ? "Change them again" : "Start"} variant={fromPhrase ? "secondary" : "primary"} onPress={() => setStarted(true)} />}>
          <Txt kind="heading">{fromPhrase ? "This account has other keys" : "Give your account other keys"}</Txt>
          <Txt tone="muted">{fromPhrase ? KEY_CHANGE_TEXT.changed : KEY_CHANGE_TEXT.fromFile}</Txt>
          <KeyedAccount publicKey={change.publicKey} />
          {fromPhrase ? <Banner tone="muted">{KEY_CHANGE_TEXT.others}</Banner> : <Txt>You need the backup file you have now, and you get a new one.</Txt>}
        </Screen>
      );
    }
  }
}
