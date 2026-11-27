/** `m:ss.s` for a millisecond offset from the round's barrier drop (negative values clamp to 0). */
export function formatClock(tMs: number): string {
  const total = Math.max(0, tMs) / 1000;
  const minutes = Math.floor(total / 60);
  const seconds = total - minutes * 60;
  return `${minutes}:${seconds.toFixed(1).padStart(4, "0")}`;
}
