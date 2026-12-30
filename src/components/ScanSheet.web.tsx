import React, { useRef, useState } from "react";
import * as Clipboard from "expo-clipboard";
import { readQrImage } from "../desktop/qr-image";
import { desktopPairingUri, MAX_PAIRING_LENGTH } from "../desktop/walletconnect-input";
import { useTask } from "../lib/use-task";
import { pairWalletConnectUri } from "../lib/walletconnect";
import { Banner } from "./Banner";
import { Button } from "./Button";
import { Input, SECRET_INPUT } from "./Input";
import { Sheet } from "./Sheet";

interface ScanSheetProps {
  visible: boolean;
  onClose: () => void;
  onPaired: () => void;
}

export function ScanSheet({ visible, onClose, onPaired }: ScanSheetProps) {
  return (
    <Sheet visible={visible} title="Connect an app" message="Paste a WalletConnect link or choose an image of its QR code." onClose={onClose}>
      {visible && <PairingForm onPaired={onPaired} />}
    </Sheet>
  );
}

function PairingForm({ onPaired }: { onPaired: () => void }) {
  const chooser = useRef<HTMLInputElement>(null);
  const [input, setInput] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const { busy, run } = useTask(setProblem);
  const edit = (value: string) => {
    setProblem(null);
    setInput(value);
  };
  const read = (file: File) => run(async () => {
    const uri = desktopPairingUri(await readQrImage(file));
    if (!uri) throw new Error("No WalletConnect URI found.");
    edit(uri);
  });
  const pair = async () => {
    const uri = desktopPairingUri(input);
    if (!uri) return setProblem("No WalletConnect URI found.");
    setProblem(null);
    if (await run(() => pairWalletConnectUri(uri))) onPaired();
  };
  return (
    <>
      <Input
        {...SECRET_INPUT}
        label="WalletConnect URI"
        mono
        value={input}
        maxLength={MAX_PAIRING_LENGTH}
        editable={!busy}
        onChangeText={edit}
        onSubmitEditing={() => { if (!busy) void pair(); }}
        placeholder="wc:..."
        end={<Button title="Paste" small variant="secondary" disabled={busy} onPress={() => void run(async () => edit(await Clipboard.getStringAsync()))} />}
      />
      <input
        ref={chooser}
        type="file"
        hidden
        accept="image/png,image/jpeg"
        onChange={({ currentTarget }) => {
          const file = currentTarget.files?.[0];
          currentTarget.value = "";
          if (file) void read(file);
        }}
      />
      {problem && <Banner tone="danger">{problem}</Banner>}
      <Button title="Choose QR image" icon="image" variant="secondary" disabled={busy} onPress={() => chooser.current?.click()} />
      <Button title="Pair" disabled={!input.trim()} loading={busy} onPress={() => void pair()} />
    </>
  );
}
