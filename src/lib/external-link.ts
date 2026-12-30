import { Linking } from "react-native";

export function openExternal(url: string): Promise<unknown> {
  return Linking.openURL(url);
}
