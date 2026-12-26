import { expect, it } from "@jest/globals";

import { typedDecimal } from "../typed-decimal";

it.each([
  ["1", "1,", "1."],
  ["", ",", "."],
  ["15", "1,5", "1.5"],
  ["12", ",", "."],
  ["10000", "1,0000", "1.0000"],
  ["1.5", "1.", "1."],
  ["1", "15", "15"]
])("%j then %j is %j", (before, after, shown) => {
  expect(typedDecimal(before, after)).toBe(shown);
});

// Two keys in a row: the field reports the second one before it shows the point.
it("keeps the point when the next digits still come with the comma", () => {
  expect(typedDecimal("1.", "1,5")).toBe("1.5");
  expect(typedDecimal("0.", "0,25")).toBe("0.25");
});

// The wallet shows a thousand as "1,000", so a copied one must not become 1.
it.each([
  ["", "1,000"],
  ["1", "1,5"],
  ["5", "5,5"],
  ["1", "1,000"],
  ["1000", "1,000"],
  ["1.", "1,000"],
  ["12000.5", "12,000.5"],
  ["1000000", "1,000,000"],
  ["1,000", "1,00"],
  ["1,0", "1,"]
])("leaves %j to %j as it is", (before, after) => {
  expect(typedDecimal(before, after)).toBe(after);
});
