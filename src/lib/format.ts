function normalizeDecimalParts(value: string):
  | { negative: boolean; integer: string; fraction: string }
  | null {
  const match = /^([+-])?(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(
    value
  );
  if (!match) {
    return null;
  }

  const integerPart = match[2] ?? "";
  const fractionPart = match[3] ?? match[4] ?? "";
  const exponent = match[5] ? Number.parseInt(match[5], 10) : 0;
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 1000) {
    return null;
  }
  const digits = `${integerPart}${fractionPart}`;
  const decimalIndex = integerPart.length + exponent;

  let integer: string;
  let fraction: string;
  if (decimalIndex <= 0) {
    integer = "0";
    fraction = `${"0".repeat(Math.abs(decimalIndex))}${digits}`;
  } else if (decimalIndex >= digits.length) {
    integer = `${digits}${"0".repeat(decimalIndex - digits.length)}`;
    fraction = "";
  } else {
    integer = digits.slice(0, decimalIndex);
    fraction = digits.slice(decimalIndex);
  }

  integer = integer.replace(/^0+(?=\d)/, "") || "0";
  return {
    negative: match[1] === "-",
    integer,
    fraction
  };
}

function groupIntegerDigits(value: string): string {
  return value.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** A number as the wallet writes every amount: 1,234.5, whatever the device's language. */
export function formatNumber(
  value: number | bigint,
  options: Intl.NumberFormatOptions = { maximumFractionDigits: 8 }
): string {
  return typeof value === "bigint" ? value.toLocaleString("en-US") : value.toLocaleString("en-US", options);
}

/** How many decimals a balance is written with when its asset does not say. */
export const DEFAULT_DECIMALS = 8;

/** What there is of a token. A balance that could not be read is unknown, never 0. */
export function availableText(raw: string | null | undefined, decimals: number | "exact"): string {
  return raw == null ? "Balance unknown" : `${formatBalance(raw, decimals)} available`;
}

/** Reviews and receipts keep all digits. A compact balance uses the display preference. */
type BalancePrecision = number | "exact" | undefined;

function displayedFraction(digits: string, precision: BalancePrecision): string {
  if (precision === "exact") return digits.replace(/0+$/, "");
  const places = typeof precision === "number" && Number.isInteger(precision)
    ? Math.min(Math.max(precision, 0), 18)
    : DEFAULT_DECIMALS;
  return digits.slice(0, places).replace(/0+$/, "");
}

/** A balance as written, cut to its decimals and never rounded up; the same as in the browser wallet. */
export function formatBalance(
  raw: string | null | undefined,
  decimals: BalancePrecision
): string {
  const value = raw?.trim();
  if (!value) {
    return "—";
  }

  const parts = normalizeDecimalParts(value);
  if (!parts) {
    return raw ?? "—";
  }

  const fraction = displayedFraction(parts.fraction, decimals);
  const hasValue = parts.integer !== "0" || fraction !== "";
  const sign = parts.negative && hasValue ? "-" : "";
  const groupedInteger = groupIntegerDigits(parts.integer);

  return fraction
    ? `${sign}${groupedInteger}.${fraction}`
    : `${sign}${groupedInteger}`;
}

/** A value as JSON, with every integer in full: `JSON.stringify` refuses those beyond a JavaScript number. */
export function jsonText(value: unknown, indent?: number): string {
  // Unknown to whoever chose the value, so that no text passes for a number.
  const mark = `${Math.random()}:`;
  const text = JSON.stringify(value, (_key, entry: unknown) => (typeof entry === "bigint" ? `${mark}${entry}` : entry), indent);
  return text.replace(new RegExp(`"${mark}(-?\\d+)"`, "g"), "$1");
}
