import React from "react";
import { Text } from "react-native";
import { fireEvent, render } from "@testing-library/react-native";
import { expect, it, jest } from "@jest/globals";

const mockWatch = jest.fn(() => () => undefined);
let mockUnlocked = true, mockAfterSetup: string | null = null;

jest.mock("expo-font", () => ({ useFonts: () => [true, null] }));
jest.mock("react-native-safe-area-context", () => {
  const mock = jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock");
  return mock.default;
});
jest.mock("../../lib/crypto-polyfill", () => ({}));
jest.mock("../../lib/walletconnect", () => ({ watchWalletConnectLinks: () => mockWatch() }));
jest.mock("../../lib/wallet-context", () => ({
  WalletProvider: ({ children }: { children: unknown }) => children,
  useWallet: () => ({ state: { loading: false, hasWallet: true, unlocked: mockUnlocked }, prefs: { afterSetup: mockAfterSetup }, toast: null })
}));
jest.mock("@xian-tech/client", () => ({}));
jest.mock("@xian-tech/provider", () => ({}), { virtual: true });
jest.mock("react-native-qrcode-svg", () => () => null);
jest.mock("../../components/AccountSwitcher", () => ({ AccountSwitcher: () => null }));
jest.mock("../../components/NetworkBadge", () => ({ NetworkBadge: () => null }));
function mockScreen(name: string) {
  return () => <Text>{name}</Text>;
}
function mockScreenLeadingTo(page: string, name: string) {
  return ({ navigation }: { navigation: { navigate(page: string): void } }) => <Text onPress={() => navigation.navigate(page)}>{name}</Text>;
}
function MockGuide({ navigation }: { navigation: { reset(state: object): void } }) {
  return <Text onPress={() => navigation.reset({ index: 1, routes: [{ name: "Main" }, { name: "Contacts" }] })}>guide page</Text>;
}
jest.mock("../../screens/HomeScreen", () => ({ HomeScreen: mockScreenLeadingTo("Contacts", "home page") }));
jest.mock("../../screens/settings/ContactsScreen", () => ({ ContactsScreen: mockScreen("contacts page") }));
jest.mock("../../screens/settings/ChangeKeysScreen", () => ({ ChangeKeysScreen: mockScreen("change keys page") }));
jest.mock("../../screens/GuideScreen", () => ({ GuideScreen: MockGuide }));
jest.mock("../../screens/ActivityScreen", () => ({ ActivityScreen: mockScreen("activity page") }));
jest.mock("../../screens/AppsScreen", () => ({ AppsScreen: mockScreen("apps page") }));
jest.mock("../../components/AppRequests", () => ({ AppRequests: mockScreen("app requests") }));
jest.mock("../../screens/PrivatePaymentsScreen", () => ({ PrivatePaymentsScreen: () => null }));
jest.mock("../../screens/LockScreen", () => ({ LockScreen: mockScreen("lock page") }));

import App from "../../../App";

it("asks about apps from any page as soon as the wallet is unlocked", async () => {
  mockUnlocked = true;
  const app = await render(<App />);

  expect(app.getByText("home page")).toBeTruthy();
  // On the page itself: iOS shows no dialog that belongs to a page in the background.
  expect(app.getByText("app requests")).toBeTruthy();
  expect(app.queryByText("activity page", { includeHiddenElements: true })).toBeNull();
});

it("notices a link from an app while the wallet is locked", async () => {
  mockWatch.mockClear();
  mockUnlocked = false;
  const app = await render(<App />);

  expect(app.getByText("lock page")).toBeTruthy();
  expect(app.queryByText("app requests")).toBeNull();
  expect(mockWatch).toHaveBeenCalledTimes(1);
});

it("leaves a page above the tabs alone when a tab is pressed", async () => {
  mockUnlocked = true;
  const app = await render(<App />);
  await fireEvent.press(app.getByText("home page"));
  expect(app.getByText("contacts page")).toBeTruthy();

  // While the page slides away on iOS, the tabs can be pressed but the page is still in the state. Taken out
  // now, its empty view would stay over all tabs and take every touch.
  await fireEvent.press(app.getByLabelText(/Activity/, { includeHiddenElements: true }));
  expect(app.getByText("activity page", { includeHiddenElements: true })).toBeTruthy();
  expect(app.getByText("contacts page")).toBeTruthy();
});

it("opens with the steps after the setup, also after an unlock, and then never again", async () => {
  mockUnlocked = false;
  mockAfterSetup = "created";
  const app = await render(<App />);
  mockUnlocked = true;
  await app.rerender(<App />);
  expect(app.queryByText("home page", { includeHiddenElements: true })).toBeNull();
  await fireEvent.press(app.getByText("guide page"));
  mockAfterSetup = null;
  await app.rerender(<App />);
  expect(app.getByText("contacts page")).toBeTruthy();
  expect(app.getByText("home page", { includeHiddenElements: true })).toBeTruthy();
  expect(app.queryByText("guide page", { includeHiddenElements: true })).toBeNull();
});
