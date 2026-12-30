import * as Clipboard from "expo-clipboard";
import { copyText } from "../copy-text";

const toast = jest.fn();
beforeEach(() => jest.clearAllMocks());

it("warns about copied secrets on the clipboard", async () => {
  await copyText("sensitive content", toast);
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith("sensitive content");
  expect(toast).toHaveBeenCalledWith("Copied. Other apps can read the clipboard.", "warning");
});

it("displays the requested confirmation for public data", async () => {
  await copyText("contract", toast, "Contract name copied.");
  expect(toast).toHaveBeenCalledWith("Contract name copied.", "success");
});

it("reports clipboard failures without exposing the copied text", async () => {
  jest.mocked(Clipboard.setStringAsync).mockRejectedValueOnce(Error("sensitive content"));
  await copyText("sensitive content", toast);
  expect(toast.mock.calls).toEqual([["Could not copy to the clipboard.", "danger"]]);
});

it("recognizes an explicitly denied copy as a failure", async () => {
  jest.mocked(Clipboard.setStringAsync).mockResolvedValueOnce(false);
  await copyText("sensitive content", toast, "Copied.");
  expect(toast.mock.calls).toEqual([["Could not copy to the clipboard.", "danger"]]);
});
