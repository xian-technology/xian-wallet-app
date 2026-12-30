/** Use the webview's asynchronous PBKDF2 implementation with the mobile vault format. */
export async function deriveKey(
  subtle: SubtleCrypto, password: Uint8Array, salt: Uint8Array, iterations: number
): Promise<Uint8Array> {
  const input = Uint8Array.from(password);
  try {
    const key = await subtle.importKey("raw", input, "PBKDF2", false, ["deriveBits"]);
    return new Uint8Array(await subtle.deriveBits({
      name: "PBKDF2", hash: "SHA-256", salt: Uint8Array.from(salt), iterations
    }, key, 256));
  } finally {
    input.fill(0);
  }
}
