// Minimap convention: point up when carried or dropped, down after the plant.
// Reference: https://www.inven.co.kr/webzine/news/?news=238103&site=valorant
export function SpikeGlyph({ planted = false }: { planted?: boolean }) {
  return (
    <g transform={planted ? "rotate(180 12 12)" : undefined} strokeLinejoin="round">
      <path d="M9.5 3.6Q12 -.5 14.5 3.6L23 18Q24 22 19.5 22H4.5Q0 22 1 18Z"
        stroke="var(--color-accent-ink)" strokeWidth="1.3" fill="currentColor" />
      <circle cx="12" cy="14" r="4.5" fill="none" stroke="var(--color-accent-ink)" strokeWidth="2.4" />
      <path fill="var(--color-accent-ink)" d="M10 4.7h4l-2 2.9zM4 19l2-3 1 3zm16 0-2-3-1 3zM12 12.5l1.5 1.5-1.5 1.5-1.5-1.5z" />
    </g>
  );
}

export function SpikeIcon({ planted = false }: { planted?: boolean }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><SpikeGlyph planted={planted} /></svg>;
}
