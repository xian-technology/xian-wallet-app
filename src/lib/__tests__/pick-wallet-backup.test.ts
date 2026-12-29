import * as Picker from "expo-document-picker";
import { pickWalletBackup } from "../pick-wallet-backup";

const cache = "file:///cache/DocumentPicker/";
const mockDelete = jest.fn(), mockRead = jest.fn();
jest.mock("expo-file-system", () => ({
  Paths: { cache: { uri: "file:///cache/" } },
  File: class {
    exists = true;
    text = mockRead;
    uri: string;
    constructor(uri: string) { this.uri = uri; }
    delete() { mockDelete(this.uri); }
  }
}));
const chosen = (uri: string) => jest.mocked(Picker.getDocumentAsync).mockResolvedValueOnce({
  canceled: false, assets: [{ uri, name: "file.json", lastModified: 0 }]
});

beforeEach(() => {
  jest.clearAllMocks();
  mockRead.mockResolvedValue("the file");
});

it.each([
  [cache + "file.json", true],
  ["content://provider/file.json", false],
  ["file:///documents/file.json", false]
])("reads %s and deletes only its own copy", async (uri, owned) => {
  chosen(uri);
  expect(await pickWalletBackup()).toEqual({ name: "file.json", contents: "the file" });
  expect(mockDelete.mock.calls).toEqual(owned ? [[uri]] : []);
});

it("leaves no copy of a file that can't be read", async () => {
  chosen(cache + "file.json");
  mockRead.mockRejectedValueOnce(new Error("read failed"));
  await expect(pickWalletBackup()).rejects.toThrow("read failed");
  expect(mockDelete).toHaveBeenCalledWith(cache + "file.json");
});
