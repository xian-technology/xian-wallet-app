interface Face {
  family: string;
  load(): Promise<unknown>;
}

export async function loadFont(family: string, fonts: Iterable<Face>) {
  const match = Array.from(fonts).find(face => face.family.replace(/^["']|["']$/g, "") === family);
  if (!match) throw new Error(`Missing font: ${family}`);
  return match.load();
}

// Expo's text-width observer can time out in WKWebView even after the font loaded.
export default class FontObserver {
  constructor(private readonly family: string) {}

  load() {
    return loadFont(this.family, document.fonts);
  }
}
