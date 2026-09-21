export function nextUniqueId(prefix: string, existing: string[]): string {
  let n = 0;
  while (existing.includes(`${prefix}${n}`)) n += 1;
  return `${prefix}${n}`;
}
