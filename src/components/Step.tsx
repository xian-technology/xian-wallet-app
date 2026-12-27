import React from "react";
import { View } from "react-native";
import { themed } from "../theme";
import { Txt } from "./Txt";

/** One of a few steps in their order. */
export function Step({ number, title, done, children }: { number: number; title: string; done?: boolean; children?: React.ReactNode }) {
  const styles = useStyles();
  return (
    <View style={styles.step}>
      <View style={[styles.number, done && styles.done]}><Txt kind="label" tone="bg">{done ? "✓" : number}</Txt></View>
      <View style={styles.body}>
        <Txt kind="heading" accessibilityLabel={done ? `${title}, done` : title}>{title}</Txt>
        {children}
      </View>
    </View>
  );
}

const useStyles = themed((colors) => ({
  step: { flexDirection: "row", gap: 14 },
  number: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: colors.ink },
  done: { backgroundColor: colors.ok },
  body: { flex: 1, minWidth: 0, gap: 13, paddingTop: 2, paddingBottom: 14 }
}));
