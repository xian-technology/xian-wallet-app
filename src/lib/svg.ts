const inline = (value: string) => /^\s*<(?:svg|\?xml)/.test(value);

/** Whether a picture is SVG markup or an SVG data URL, so that nothing has to be fetched to draw it. */
export const isEmbeddedSvg = (value: string) => inline(value) || /^\s*data:image\/svg\+xml/i.test(value);

/**
 * The markup of an embedded SVG, or null if it may point outside itself:
 * react-native-svg, unlike an image element, would load what it points at.
 */
export function drawableSvg(value: string): string | null {
  try {
    const svg = inline(value) ? value : decode(value);
    const drawn = svg.replace(/\sxmlns(?::\w+)?=(["'])https?:\/\/www\.w3\.org\/[^"']*\1/g, "");
    return /<[^>\s]*image|@import|<!|&#|\/\//i.test(drawn) ? null : svg;
  } catch {
    return null;
  }
}

function decode(url: string): string {
  const comma = url.indexOf(",");
  const body = url.slice(comma + 1);
  return url.slice(0, comma).endsWith(";base64") ? atob(body) : decodeURIComponent(body);
}
