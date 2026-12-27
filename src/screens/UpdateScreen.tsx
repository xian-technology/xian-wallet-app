import React from "react";
import { View } from "react-native";
import { useInsets } from "../components/Screen";
import { Seal, Watermark } from "../components/Seal";
import { Txt } from "../components/Txt";
import { NewerWalletDataError } from "../lib/newer-wallet";
import { GUTTER, useColors } from "../theme";

/** Instead of the wallet, when a newer version of the app saved it. */
export function UpdateScreen() {
  const { top, bottom } = useInsets();
  const { bg } = useColors();
  return (
    <View style={{ flex: 1, overflow: "hidden", justifyContent: "center", gap: 16, paddingHorizontal: GUTTER, paddingTop: top, paddingBottom: bottom, backgroundColor: bg }}>
      <Watermark size={420} style={{ top: -40, right: -150 }} />
      <Seal size={76} />
      <Txt kind="display" style={{ marginTop: 8 }}>Update the app</Txt>
      <Txt tone="muted">{new NewerWalletDataError().message}</Txt>
    </View>
  );
}
