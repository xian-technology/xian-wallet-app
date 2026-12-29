import React, { useEffect, useState } from "react";
import { View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { CameraView, useCameraPermissions } from "expo-camera";

import { useTask } from "../lib/use-task";
import { extractWalletConnectUri, pairWalletConnectUri } from "../lib/walletconnect";
import { RADIUS, themed } from "../theme";
import { Banner } from "./Banner";
import { Button } from "./Button";
import { CODE_INPUT, Input } from "./Input";
import { Enter } from "./motion";
import { Sheet } from "./Sheet";

interface ScanSheetProps {
  visible: boolean;
  onClose: () => void;
  /** The app has the code and asks for the connection next. */
  onPaired: () => void;
}

/** Connects an app on another screen by the code it shows. */
export function ScanSheet({ visible, onClose, onPaired }: ScanSheetProps) {
  return (
    <Sheet visible={visible} title="Scan the code" message="Point the camera at the WalletConnect code of the app." onClose={onClose}>
      <Scanner onPaired={onPaired} />
    </Sheet>
  );
}

function Scanner({ onPaired }: { onPaired: () => void }) {
  const styles = useStyles();
  const [permission, askForCamera] = useCameraPermissions();
  const [problem, setProblem] = useState<string | null>(null);
  const { busy, run } = useTask(setProblem);
  const closed = permission?.granted === false;
  useEffect(() => { if (closed) void askForCamera(); }, [closed, askForCamera]);

  const pair = async (value: string) => {
    const uri = extractWalletConnectUri(value);
    if (!uri) return setProblem("No WalletConnect URI found.");
    if (await run(() => pairWalletConnectUri(uri))) onPaired();
  };
  return (
    <>
      {permission?.granted && (
        <CameraView
          style={styles.camera}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={busy ? undefined : ({ data }) => void pair(data)}
        />
      )}
      {permission?.status === "denied" && <Banner tone="warning">The wallet may not use the camera.</Banner>}
      {problem && <Banner tone="danger">{problem}</Banner>}
      <UriEntry busy={busy} onPair={pair} />
    </>
  );
}

/** The way in without the camera: closed until asked for. */
function UriEntry({ busy, onPair }: { busy: boolean; onPair: (uri: string) => Promise<void> }) {
  const [uri, setUri] = useState<string | null>(null);
  if (uri === null) {
    return <Button title="Paste WalletConnect URI" variant="ghost" onPress={() => setUri("")} />;
  }
  return (
    <Enter style={{ gap: 10 }}>
      <Input
        {...CODE_INPUT}
        mono
        label="WalletConnect URI"
        value={uri}
        onChangeText={setUri}
        placeholder="wc:..."
        end={<Button title="Paste" variant="secondary" small onPress={() => void Clipboard.getStringAsync().then(setUri)} />}
      />
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Button title="Cancel" variant="secondary" style={{ flex: 1 }} onPress={() => setUri(null)} disabled={busy} />
        <Button title="Pair" style={{ flex: 1 }} onPress={() => void onPair(uri)} loading={busy} disabled={!uri.trim()} />
      </View>
    </Enter>
  );
}

const useStyles = themed(() => ({
  camera: { height: 320, borderRadius: RADIUS, overflow: "hidden" }
}));
