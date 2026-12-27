import React, { useCallback, useEffect, useState, type ReactNode } from "react";
import { Image, StyleSheet, View } from "react-native";
import { SvgUri, SvgXml } from "react-native-svg";

import { drawableSvg, isEmbeddedSvg } from "../lib/svg";

/** A square picture by address or SVG markup, with `fallback` in its place until it is there. */
export function Logo({ uri, size, fallback }: { uri?: string; size: number; fallback: ReactNode }) {
  const [shown, setShown] = useState(false);
  useEffect(() => setShown(false), [uri]);
  // SvgUri loads the picture again whenever these change.
  const onLoad = useCallback(() => setShown(true), []);
  const onError = useCallback(() => setShown(false), []);

  if (!uri) return <>{fallback}</>;
  if (isEmbeddedSvg(uri)) return <EmbeddedSvg key={uri} xml={drawableSvg(uri)} size={size} fallback={fallback} />;
  const box = { width: size, height: size };
  return (
    <View style={box}>
      {!shown && fallback}
      <View style={[StyleSheet.absoluteFill, { opacity: shown ? 1 : 0 }]}>
        {/\.svg(?:[?#].*)?$/i.test(uri.trim())
          ? <SvgUri testID="logo-svg-uri" uri={uri} {...box} onLoad={onLoad} onError={onError} />
          : <Image testID="logo-image" source={{ uri }} style={box} resizeMode="contain" onLoad={onLoad} onError={onError} />}
      </View>
    </View>
  );
}

function EmbeddedSvg({ xml, size, fallback }: { xml: string | null; size: number; fallback: ReactNode }) {
  const [failed, setFailed] = useState(false);
  return failed || !xml ? <>{fallback}</> : <SvgXml testID="logo-svg" xml={xml} width={size} height={size} onError={() => setFailed(true)} />;
}
