import { expect, it } from "@jest/globals";
import { desktopPairingUri } from "../walletconnect-input";

const key = "a".repeat(64);
const uri = `wc:${key}@2?relay-protocol=irn&symKey=${key}&methods=xian_signMessage%2Cxian_sendCall`;

it("accepts a pasted pairing or a QR code from the Xian app chooser", () => {
  expect(desktopPairingUri(" " + uri + "\n")).toBe(uri);
  expect(desktopPairingUri("xianwallet://wc?uri=" + encodeURIComponent(uri))).toBe(uri);
});

it.each([
  "not a code", "https://example.com?uri=" + encodeURIComponent(uri),
  "xianwallet://other?uri=" + encodeURIComponent(uri),
  uri.replace("@2", "@1"), uri.replace(key, "notatopic"), uri.replace("irn", "outside"),
  uri.replace("symKey=", "symKey=short"), uri + "&symKey=" + key,
  uri + "&relay-protocol=irn", uri.replace("symKey=", "other="),
  uri.replace("relay-protocol=", "other="), uri + "#link",
  uri + "&other=" + key.repeat(128), "wc:topic@2?symKey=wrong"
])("declines an unrelated or invalid desktop pairing URI (%#)", value => {
  expect(desktopPairingUri(value)).toBeNull();
});


it("accepts a link at the size limit and rejects additional data", () => {
  const max = (uri + "&extra=").padEnd(8192, "x");
  expect(desktopPairingUri(max)).toEqual(max);
  expect(desktopPairingUri(max + "x")).toBeNull();
});
