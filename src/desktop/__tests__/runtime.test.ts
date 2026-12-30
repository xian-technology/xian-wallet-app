import { pbkdf2Sync } from "node:crypto";
import { deriveKey } from "../derive-key";
import { loadFont } from "../font-observer";
import { applyTheme, currentTheme } from "../../theme/appearance.web";

test("desktop derives the same 32-byte key as the native wallet, including non-ASCII passwords", async () => {
  const password = new TextEncoder().encode("A test 🐚 passphrase");
  const salt = Uint8Array.from([1, 2, 3, 4]);
  const key = await deriveKey(globalThis.crypto.subtle, password, salt, 600_000);
  expect(key).toEqual(new Uint8Array(pbkdf2Sync(password, salt, 600_000, 32, "sha256")));
});

test("loads an exact font face in WebKit without waiting on text measurement", async () => {
  const load = jest.fn(async () => "ready");
  const faces = [{ family: '"Archivo-Regular"', load }];
  await expect(loadFont("Archivo-Regular", faces)).resolves.toBe("ready");
  await expect(loadFont("Archivo", faces)).rejects.toThrow();
  expect(load).toHaveBeenCalledTimes(1);
});

test("desktop appearance can be overridden and returned to the system preference", () => {
  applyTheme("dark");
  expect(currentTheme()).toBe("dark");
  applyTheme("light");
  expect(currentTheme()).toBe("light");
  applyTheme("system");
  expect(currentTheme()).toBe("system");
});

test("desktop wipes the temporary password copy even when WebCrypto refuses a key", async () => {
  const password = Uint8Array.of(9, 8, 7);
  let copy: Uint8Array | undefined;
  const subtle = Object.create(globalThis.crypto.subtle);
  subtle.importKey = async (_: string, input: Uint8Array) => {
    copy = input;
    throw new Error("Key rejected");
  };
  await expect(deriveKey(subtle, password, new Uint8Array(), 1)).rejects.toThrow("Key rejected");
  expect(copy).toEqual(new Uint8Array(3));
  expect(password).toEqual(Uint8Array.of(9, 8, 7));
});
