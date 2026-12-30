import React, { useState } from "react";
import { Platform, View } from "react-native";
import { copyText } from "../lib/copy-text";
import { upgradeNotice, type NewKeysOpen } from "@xian-tech/client";
import { MIN_PASSWORD_LENGTH, newPasswordProblem } from "../lib/new-password";
import { pickWalletBackup } from "../lib/pick-wallet-backup";
import { saveFile } from "../lib/private-files";
import { useTask } from "../lib/use-task";
import { useWallet } from "../lib/wallet-context";
import { AddressBlock, shortAddress } from "./Address";
import { Banner } from "./Banner";
import { Button } from "./Button";
import { Card, Fact } from "./Card";
import { ChosenFile, NO_FILE, type BackupFile } from "./ChosenFile";
import { Disclosure } from "./Disclosure";
import { Input } from "./Input";
import { Screen, Working } from "./Screen";
import { Step } from "./Step";
import { Txt } from "./Txt";

/** One reason for new keys: an old account, or a recovery phrase that somebody saw. */
export interface NewKeysWay {
  words: {
    why: string;
    lead: string;
    /** What the backup file replaces. */
    afterwards: string;
    final: string;
    hurry: string;
    title: string;
    /** The last button, without the cost. */
    button: string;
  };
  makeFile(password: string): Promise<string>;
  checkFile(file: string, password: string): Promise<unknown>;
  /** The keys that allow the change are in the file from before, which the last step asks for. */
  needsFile?: true;
  send(cost: string, old?: BackupFile): Promise<unknown>;
  look(): Promise<unknown>;
}
type Open = NewKeysOpen & { publicKey: string; error?: string };
interface Props {
  open: Open;
  way: NewKeysWay;
  /** What the holder should know before the first step. */
  children?: React.ReactNode;
}

/** New keys for an account: save the backup, open it again, send. */
export function NewKeys(props: Props) {
  return props.open.missing === null ? <Steps {...props} /> : <TooLittle {...props} />;
}

export function KeysSent() {
  return <Working label="Your account gets its new keys…" note="You can close the wallet and look again later: nothing gets lost." />;
}

export function KeyedAccount({ publicKey, children }: { publicKey: string; children?: React.ReactNode }) {
  const { state } = useWallet();
  const name = state.accounts.find((account) => account.publicKey === publicKey)?.name ?? "Account";
  return (
    <Card>
      <Fact label={name} value={shortAddress(publicKey)} mono />
      {children}
    </Card>
  );
}

/** The account is here, its current keys are in a file: opened here, it works again in its place. */
export function OpenChangedKeys({ state, publicKey, look, children }: { state: "replaced" | "elsewhere"; publicKey: string; look: () => Promise<unknown>; children?: React.ReactNode }) {
  const { controller, showToast } = useWallet();
  const opening = useTask();
  const [password, setPassword] = useState("");
  const { title, text } = upgradeNotice({ state })!;
  const open = () => opening.run(async () => {
    const file = await pickWalletBackup();
    if (!file) return;
    await controller!.openChangedKeys(file.contents, password);
    setPassword("");
    await look();
    showToast("The file has the keys of this account. You can use it here again.", "success");
  });
  return (
    <Screen>
      <Txt kind="heading">{title}</Txt>
      <Txt tone="muted">{text}</Txt>
      <KeyedAccount publicKey={publicKey} />
      <Input label="Password of the file" value={password} onChangeText={setPassword} secureTextEntry />
      <Button title="Choose the backup file" icon="folder" loading={opening.busy} disabled={opening.busy || !password} onPress={() => void open()} />
      {children}
    </Screen>
  );
}

function TooLittle({ open, way: { words }, children }: Props) {
  const { showToast } = useWallet();
  const copy = () => copyText(open.publicKey, showToast, "Address copied.");
  return (
    <Screen footer={<Button title="Copy address" icon="copy" onPress={() => void copy()} />}>
      <Txt tone="muted">{`${words.why} This costs ${open.cost} XIAN, and the account has too little.`}</Txt>
      <KeyedAccount publicKey={open.publicKey}>
        <Fact label="Balance" value={`${open.balance} XIAN`} />
        <Fact label="Cost" value={`${open.cost} XIAN`} />
        <Fact label="Missing" value={`${open.missing} XIAN`} tone="warning" />
      </KeyedAccount>
      <Card title={`Get ${open.missing} XIAN`}>
        <Txt>Ask somebody to send at least this much to your address. This page goes on as soon as it arrives.</Txt>
        <AddressBlock address={open.publicKey} onPress={() => void copy()} />
      </Card>
      {children}
    </Screen>
  );
}

function Steps({ open, way, children }: Props) {
  const { showToast } = useWallet();
  const saving = useTask(), checking = useTask(), sending = useTask();
  const [password, setPassword] = useState("");
  const [repeated, setRepeated] = useState("");
  const [filePassword, setFilePassword] = useState("");
  const [old, setOld] = useState(NO_FILE);
  const busy = saving.busy || checking.busy || sending.busy;
  const saved = open.keys === "saved";
  const { words } = way;

  const save = () => saving.run(async () => {
    const problem = newPasswordProblem(password, repeated);
    if (problem) throw new Error(problem);
    const file = await way.makeFile(password);
    await way.look();
    const stored = await saveFile(`xian-wallet-new-keys-${new Date().toISOString().slice(0, 10)}.json`, file);
    // The next step is about knowing it, not about copying it from above.
    setPassword("");
    setRepeated("");
    showToast(stored ? "File saved. Now check that it opens." : "Once the file is saved, check that it opens.", stored ? "success" : "info");
  });
  const check = () => checking.run(async () => {
    const file = await pickWalletBackup();
    if (!file) return;
    await way.checkFile(file.contents, filePassword);
    setFilePassword("");
    await way.look();
    showToast("The file opens and has your new keys.", "success");
  });
  const send = () => sending.run(async () => {
    try {
      await way.send(open.cost, way.needsFile && old);
    } finally {
      await way.look().catch(() => undefined);
    }
  });

  const saveStep = (
    <>
      <Txt>
        The file holds your new keys. Afterwards it is <Txt kind="title">the only way back</Txt>{` to this account: ${words.afterwards}, and nobody can reset the password.`}
      </Txt>
      <Input label="Password for the file" value={password} onChangeText={setPassword} secureTextEntry placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`} />
      <Input label="Repeat it" value={repeated} onChangeText={setRepeated} secureTextEntry />
      <Button title={open.keys === "none" ? "Save backup file" : "Save the file again"} variant={open.keys === "none" ? "primary" : "secondary"} loading={saving.busy} disabled={busy || !password} onPress={() => void save()} />
      <Txt kind="note" tone="muted">
        {Platform.OS === "web"
          ? "Keep another copy on a different device and write the password down somewhere else."
          : "Keep it outside this phone too, for example in your cloud storage or on a computer, and write the password down somewhere else."}
      </Txt>
    </>
  );
  const checkStep = (
    <>
      <Txt>Choose the file you just saved. The wallet opens it with your password, so you know that both are right.</Txt>
      <Input label="Password of the file" value={filePassword} onChangeText={setFilePassword} secureTextEntry editable={open.keys !== "none"} />
      <Button title="Choose the saved file" icon="folder" variant={open.keys === "created" ? "primary" : "secondary"} loading={checking.busy} disabled={busy || open.keys === "none" || !filePassword} onPress={() => void check()} />
    </>
  );

  return (
    <Screen>
      <Txt tone="muted">{words.lead}</Txt>
      <KeyedAccount publicKey={open.publicKey}>
        <Fact label="Balance" value={`${open.balance} XIAN`} />
      </KeyedAccount>
      {children}
      <Step number={1} title="Save your backup" done={saved}>{saved ? <Disclosure title="Save it again">{saveStep}</Disclosure> : saveStep}</Step>
      <Step number={2} title="Check that it opens" done={saved}>{!saved && checkStep}</Step>
      <Step number={3} title={words.title}>
        <View style={{ gap: 9 }}>
          <Txt>It costs <Txt kind="title">{`${open.cost} XIAN`}</Txt>. {`${open.left} XIAN stay in your account.`}</Txt>
          <Txt><Txt kind="title">It can’t be undone.</Txt> {words.final}</Txt>
          <Txt>{words.hurry}</Txt>
        </View>
        {open.error && <Banner tone="danger">{open.error}</Banner>}
        {way.needsFile && <ChosenFile title="Choose the file from before" file={old} onChange={setOld} disabled={busy || !saved} />}
        <Button title={`${words.button} for ${open.cost} XIAN`} variant="sign" loading={sending.busy} disabled={busy || !saved || (way.needsFile && !(old.contents && old.password))} onPress={() => void send()} />
        {sending.busy && <Txt kind="note" tone="muted">This can take a minute or two. Keep the wallet open.</Txt>}
      </Step>
    </Screen>
  );
}
