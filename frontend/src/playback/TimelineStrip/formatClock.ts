/** `m:ss.s` for a millisecond offset from the round's barrier drop (negative values clamp to 0). */
export function formatClock(tMs: number): string {
  // Round to a tenth first, so 59.96 s reads 1:00.0 and never 0:60.0.
  const tenths = Math.round(Math.max(0, tMs) / 100);
  const minutes = Math.floor(tenths / 600);
  const seconds = (tenths - minutes * 600) / 10;
  return `${minutes}:${seconds.toFixed(1).padStart(4, "0")}`;
}
