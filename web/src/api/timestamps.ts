// Date.parse stops at milliseconds. The service timestamps observations to the microsecond.
export function timestampMicros(at: string) {
  const fraction = /\.(\d+)/.exec(at)?.[1] ?? "";
  return Date.parse(at) * 1000 + Number(fraction.padEnd(6, "0").slice(3, 6));
}
