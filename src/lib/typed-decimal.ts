/**
 * What a decimal field shows after an edit: a comma typed on the number keys is
 * a point, because many phones have only a comma there. Pasted text stays as it
 * is: "1,000" can mean a thousand, and no parser accepts it.
 */
export function typedDecimal(before: string, after: string): string {
  let start = 0;
  while (start < before.length && before[start] === after[start]) start++;
  let same = 0;
  while (same < Math.min(before.length, after.length) - start && before.at(-1 - same) === after.at(-1 - same)) same++;

  const typed = after.slice(start, after.length - same);
  const replaced = before.slice(start, before.length - same);
  // The next digits can arrive before the field shows the point.
  const comma = replaced === "." ? /^,\d{0,2}$/ : /^,$/;
  // Pasting "1,000" over 1000 looks like a comma typed in the middle.
  const thousands = /^\d{3}(?!\d)/.test(after.slice(after.length - same));
  if (!comma.test(typed) || thousands) return after;
  return `${after.slice(0, start)}.${after.slice(start + 1)}`;
}
