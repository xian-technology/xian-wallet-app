import "@walletconnect/react-native-compat";
import "fast-text-encoding";

import * as Linking from "expo-linking";

export const walletDescription = "Xian mobile wallet";

export function watchAppLinks(arrived: (url: string) => void): () => void {
  let active = true;
  void Linking.getInitialURL().then((url) => {
    if (active && url) arrived(url);
  });
  const subscription = Linking.addEventListener("url", ({ url }) => arrived(url));
  return () => {
    active = false;
    subscription.remove();
  };
}
