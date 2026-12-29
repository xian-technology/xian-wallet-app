import React from "react";
import { View } from "react-native";
import { useColors } from "../theme";
import { IconButton } from "./Button";
import { Enter } from "./motion";
import { Screen, useInsets } from "./Screen";
import { Txt } from "./Txt";

/** One step of the way to a wallet: it can be left again unless `onBack` is missing. */
export function StepPage({ title, lead, stage, onBack, footer, children }: {
  title: string;
  lead: string;
  /** How far a new wallet is. */
  stage?: string;
  onBack?: () => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { top } = useInsets();
  const { bg } = useColors();
  return (
    <View style={{ flex: 1, paddingTop: top, backgroundColor: bg }}>
      <Screen footer={footer}>
        {onBack ? <View style={{ marginLeft: -11 }}><IconButton icon="arrow-left" label="Back" tone="ink" onPress={onBack} /></View> : <View style={{ height: 22 }} />}
        <Enter key={title} style={{ gap: 18 }}>
          <View style={{ gap: 8 }}>
            {stage && <Txt kind="label" tone="muted">{stage}</Txt>}
            <Txt kind="display">{title}</Txt>
            <Txt tone="muted">{lead}</Txt>
          </View>
          {children}
        </Enter>
      </Screen>
    </View>
  );
}
