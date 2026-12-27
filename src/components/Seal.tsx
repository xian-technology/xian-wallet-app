import React, { useEffect, useState } from "react";
import { Image, View, type ViewStyle } from "react-native";
import Svg, { Path, SvgXml } from "react-native-svg";
import { accountSealPath, SEAL_CELLS } from "../lib/account-seal";
import { drawableSvg } from "../lib/svg";
import { MARK_PATH, MARK_VIEW_BOX } from "../theme/brand";
import { PAPER, useColors } from "../theme";

export function Mark({ size, color }: { size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox={MARK_VIEW_BOX}>
      <Path d={MARK_PATH} fill={color} />
    </Svg>
  );
}

/** The seal: the Xian mark stamped out of red. */
export function Seal({ size, round = false }: { size: number; round?: boolean }) {
  const { seal } = useColors();
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: round ? size / 2 : size * 0.235,
        backgroundColor: seal,
        alignItems: "center",
        justifyContent: "center"
      }}
    >
      <Mark size={size * 0.62} color={PAPER} />
    </View>
  );
}

/** The mark behind a page, too faint to compete with it. */
export function Watermark({ size, style }: { size: number; style?: ViewStyle }) {
  const { ink } = useColors();
  return (
    <View pointerEvents="none" style={[{ position: "absolute", opacity: 0.045 }, style]}>
      <Mark size={size} color={ink} />
    </View>
  );
}

/** Tells accounts apart at a glance; the address stays the identity. `image` is the picture of the account's name. */
export function AccountSeal({ address, image, size = 34 }: { address: string; image?: string | null; size?: number }) {
  const { ink, bg } = useColors();
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [image]);
  const isSvg = image?.startsWith("data:image/svg+xml") ?? false;
  const svg = isSvg ? drawableSvg(image!) : null;

  if (image && !failed && (svg || !isSvg)) {
    const box = { width: size, height: size, borderRadius: size * 0.28 };
    const onError = () => setFailed(true);
    return (
      <View style={[box, { overflow: "hidden" }]}>
        {svg
          ? <SvgXml testID="account-picture-svg" xml={svg} width={size} height={size} onError={onError} />
          : <Image testID="account-picture" source={{ uri: image }} style={box} onError={onError} />}
      </View>
    );
  }
  return (
    <View testID="account-seal" style={{ width: size, height: size, padding: size * 0.19, borderRadius: size * 0.28, backgroundColor: ink }}>
      <Svg width="100%" height="100%" viewBox={`0 0 ${SEAL_CELLS} ${SEAL_CELLS}`}>
        <Path d={accountSealPath(address)} fill={bg} />
      </Svg>
    </View>
  );
}
