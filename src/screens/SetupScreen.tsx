import React, { useEffect, useState } from "react";
import { BackHandler, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { Banner } from "../components/Banner";
import { Button } from "../components/Button";
import { Input, SECRET_INPUT } from "../components/Input";
import { Enter } from "../components/motion";
import { Phrase } from "../components/Phrase";
import { Group, Row } from "../components/Row";
import { useInsets } from "../components/Screen";
import { Seal, Watermark } from "../components/Seal";
import { StepPage } from "../components/StepPage";
import { Txt } from "../components/Txt";
import { lightTap } from "../lib/haptics";
import { MIN_PASSWORD_LENGTH, newPasswordProblem } from "../lib/new-password";
import { pickWalletBackup } from "../lib/pick-wallet-backup";
import { isAccountFile, parseWalletBackupJson } from "../lib/wallet-backup";
import { useWallet } from "../lib/wallet-context";
import { GUTTER, useColors } from "../theme";

type Form = "create" | "phrase" | "key" | "backup";
type Step = "welcome" | "import" | Form;

const FORMS: Record<Form, { title: string; lead: string; submit: string }> = {
  create: {
    title: "Create wallet",
    lead: "Your password unlocks the wallet on this device. Next you save a recovery phrase that restores it anywhere.",
    submit: "Create wallet"
  },
  phrase: {
    title: "Recovery phrase",
    lead: "Enter the 12 or 24 words in their order, separated by spaces.",
    submit: "Import recovery phrase"
  },
  key: {
    title: "Private key",
    lead: "Brings back this one account. It has no recovery phrase, so keep the key.",
    submit: "Import private key"
  },
  backup: {
    title: "Backup file",
    lead: "Restores accounts, networks and assets from an encrypted backup.",
    submit: "Import backup"
  }
};

function Welcome({ go }: { go: (step: Step) => void }) {
  const { top, bottom } = useInsets();
  const { bg } = useColors();
  return (
    <View style={{ flex: 1, overflow: "hidden", backgroundColor: bg, padding: GUTTER, paddingTop: top + GUTTER, paddingBottom: Math.max(bottom, GUTTER) }}>
      <Watermark size={470} style={{ top: 30, right: -170 }} />
      <View style={{ flex: 1, justifyContent: "center", gap: 14 }}>
        <Enter kind="stamp" style={{ alignSelf: "flex-start", marginBottom: 12 }}><Seal size={84} /></Enter>
        <Enter order={3}><Txt kind="display" style={{ fontSize: 40, lineHeight: 44, letterSpacing: -1.7 }}>Xian Wallet</Txt></Enter>
        <Enter order={4}><Txt tone="muted" style={{ maxWidth: 290 }}>Your keys stay on this device, encrypted with your password.</Txt></Enter>
      </View>
      <Enter order={6} style={{ gap: 10 }}>
        <Button title="Create wallet" onPress={() => go("create")} />
        <Button title="I already have a wallet" variant="secondary" onPress={() => go("import")} />
      </Enter>
    </View>
  );
}

function ImportChoices({ go }: { go: (step: Step) => void }) {
  return (
    <StepPage title="Import wallet" lead="What did you save from your wallet?" onBack={() => go("welcome")}>
      <Group>
        <Row title="Recovery phrase" note="12 or 24 words" icon="list" leads="in" onPress={() => go("phrase")} />
        <Row title="Private key" note="64 characters, one account" icon="key" leads="in" onPress={() => go("key")} />
        <Row title="Backup file" note="Of a whole wallet or of one account" icon="file-text" leads="in" onPress={() => go("backup")} />
      </Group>
    </StepPage>
  );
}

function PhrasePage({ phrase, onDone }: { phrase: string; onDone: (saved: boolean) => void }) {
  const { showToast } = useWallet();
  const [covered, setCovered] = useState(true);
  const copy = async () => {
    lightTap();
    await Clipboard.setStringAsync(phrase);
    showToast("Copied. Other apps can read the clipboard.", "warning");
  };
  return (
    <StepPage
      title="Save your recovery phrase"
      lead="You need these words if you lose this device or forget your password. Write them down in order and never share them."
      stage="Step 2 of 2"
      footer={
        <View style={{ flexDirection: "row", gap: 10 }}>
          <Button title="Later" variant="secondary" style={{ flex: 1 }} onPress={() => onDone(false)} />
          <Button title="I saved it" disabled={covered} style={{ flex: 1 }} onPress={() => onDone(true)} />
        </View>
      }
    >
      <Phrase phrase={phrase} onUncover={covered ? () => setCovered(false) : undefined} />
      {!covered && <Button title="Copy" icon="copy" variant="ghost" onPress={() => void copy()} />}
    </StepPage>
  );
}

interface SetupFormProps {
  form: Form;
  /** The wallet is made to hold the account of a file that was chosen before. */
  forAccountFile: boolean;
  onBack: () => void;
  onPhrase: (phrase: string) => void;
  onAccountFile: () => void;
}

function SetupForm({ form, forAccountFile, onBack, onPhrase, onAccountFile }: SetupFormProps) {
  const { refresh, controller, updatePrefs } = useWallet();
  const [password, setPassword] = useState("");
  const [repeated, setRepeated] = useState("");
  const [secret, setSecret] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What was wrong is being put right.
  useEffect(() => setError(null), [secret, password, repeated]);
  const text = FORMS[form];
  const isBackup = form === "backup";

  const problem = (): string | null => {
    if (form !== "create" && !secret.trim()) return `Enter your ${text.title.toLowerCase()}.`;
    if (isBackup) return password ? null : "Enter the backup password.";
    return newPasswordProblem(password, repeated);
  };

  const makeWallet = async (wallet: NonNullable<typeof controller>): Promise<string | undefined> => {
    if (isBackup) {
      await wallet.importWalletBackup(parseWalletBackupJson(secret.trim()), password);
      return undefined;
    }
    const { mnemonic } = await wallet.createWallet({
      password,
      ...(form === "phrase" && { mnemonic: secret.trim() }),
      ...(form === "key" && { privateKey: secret.trim() })
    });
    return mnemonic;
  };

  const submit = async () => {
    if (!controller) return;
    const found = problem();
    setError(found);
    if (found) return;
    if (isBackup && isAccountFile(secret)) return onAccountFile();
    setLoading(true);
    try {
      const mnemonic = await makeWallet(controller);
      // Whoever typed the words in has them already.
      const phrase = form === "create" ? mnemonic : undefined;
      // Remembered before the words are shown: the reminder outlives a closed app.
      await updatePrefs({
        phraseUnsaved: phrase !== undefined,
        afterSetup: form === "create" ? "created" : "restored",
        accountFileWaits: forAccountFile
      });
      if (phrase) {
        onPhrase(phrase);
      } else {
        await refresh();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "The wallet could not be created.");
    } finally {
      setLoading(false);
    }
  };

  const chooseFile = async () => {
    try {
      const file = await pickWalletBackup();
      if (!file) return;
      const json = file.contents.trim();
      if (!json) throw new Error("The file is empty.");
      if (isAccountFile(json)) return onAccountFile();
      parseWalletBackupJson(json);
      setSecret(json);
      setFileName(file.name ?? "backup file");
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The file could not be read.");
      setFileName(null);
    }
  };

  return (
    <StepPage
      title={text.title}
      lead={text.lead}
      stage={form === "create" ? "Step 1 of 2" : undefined}
      onBack={onBack}
      footer={
        <>
          {error && <Banner tone="danger">{error}</Banner>}
          <Button title={text.submit} onPress={() => void submit()} loading={loading} />
        </>
      }
    >
      {forAccountFile && <Banner tone="muted">Your file holds one account, not a whole wallet. First you create the wallet it goes into. Then you open the file.</Banner>}
      {form === "phrase" && (
        <Input {...SECRET_INPUT} mono multiline label="Recovery phrase" value={secret} onChangeText={setSecret} placeholder="word word word …" />
      )}
      {form === "key" && (
        <Input {...SECRET_INPUT} mono label="Private key" value={secret} onChangeText={setSecret} placeholder="64 hexadecimal characters" />
      )}
      {isBackup && (
        <>
          <Button title={fileName ?? "Choose backup file"} icon={fileName ? "check" : "folder"} variant="secondary" onPress={() => void chooseFile()} />
          <Input
            {...SECRET_INPUT}
            mono
            multiline
            label="Or paste its contents"
            value={fileName ? "" : secret}
            onChangeText={(value) => {
              setSecret(value);
              setFileName(null);
            }}
            placeholder={'{"kind":"xian-wallet-backup", …}'}
          />
        </>
      )}
      <Input
        label={isBackup ? "Backup password" : "Password"}
        placeholder={isBackup ? undefined : `At least ${MIN_PASSWORD_LENGTH} characters`}
        secureTextEntry
        value={password}
        onChangeText={setPassword}
      />
      {!isBackup && <Input label="Repeat it" secureTextEntry value={repeated} onChangeText={setRepeated} />}
    </StepPage>
  );
}

const previousStep = (step: Step): Step => (step === "import" || step === "create" ? "welcome" : "import");

export function SetupScreen() {
  const { refresh, updatePrefs } = useWallet();
  const [step, setStep] = useState<Step>("welcome");
  const [phrase, setPhrase] = useState<string | null>(null);
  const [forAccountFile, setForAccountFile] = useState(false);
  const go = (next: Step, accountFile = false) => {
    setStep(next);
    setForAccountFile(accountFile);
  };

  useEffect(() => {
    if (step === "welcome") return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      // The words are left only by one of the two buttons below them.
      if (!phrase) go(previousStep(step));
      return true;
    });
    return () => back.remove();
  }, [phrase, step]);

  if (phrase) {
    return (
      <PhrasePage
        phrase={phrase}
        onDone={async (saved) => {
          if (saved) await updatePrefs({ phraseUnsaved: false });
          await refresh();
        }}
      />
    );
  }
  if (step === "welcome") return <Welcome go={go} />;
  if (step === "import") return <ImportChoices go={go} />;
  return (
    <SetupForm
      key={step}
      form={step}
      forAccountFile={forAccountFile}
      onBack={() => go(previousStep(step))}
      onPhrase={setPhrase}
      onAccountFile={() => go("create", true)}
    />
  );
}
