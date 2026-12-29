import React from "react";
import { View } from "react-native";
import type { ConnectedApp } from "@xian-tech/client";

import { PAPER, themed } from "../theme";
import { Logo } from "./Logo";
import { assetColor } from "./TokenAvatar";
import { Txt } from "./Txt";

/** The picture of an app, with its letter in that place until it is there. */
export function AppIcon({ icon, letter, host }: Pick<ConnectedApp, "icon" | "letter" | "host">) {
  const styles = useStyles();
  return (
    <View style={styles.frame}>
      <Logo
        uri={icon}
        size={38}
        fallback={<View style={[styles.letter, { backgroundColor: assetColor(host) }]}><Txt kind="title" style={{ color: PAPER }}>{letter}</Txt></View>}
      />
    </View>
  );
}

const useStyles = themed((colors) => ({
  frame: { width: 38, height: 38, borderRadius: 11, borderCurve: "continuous", overflow: "hidden", backgroundColor: colors.sunken },
  letter: { width: 38, height: 38, alignItems: "center", justifyContent: "center" }
}));
