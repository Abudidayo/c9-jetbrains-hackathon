/** The spike as the prototype draws it, in the colour of the text around it. */
export function SpikeIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
    <path d="M8 2.6h8a1.4 1.4 0 0 1 1.4 1.4V6H6.6V4A1.4 1.4 0 0 1 8 2.6zM9.4 6h5.2v2.6H9.4zM5.2 8.6h13.6l2.4 2.6v6.2l-2.4 2.8H5.2L2.8 17.4v-6.2z" />
    <g fill="none" stroke="var(--color-canvas)" strokeLinecap="round">
      <circle cx="12" cy="14.3" r="3.3" strokeWidth="1.5" />
      <path d="M5.6 12v4.6M18.4 12v4.6" strokeWidth="1.2" />
    </g>
    <circle cx="12" cy="14.3" r="1.1" fill="var(--color-canvas)" />
  </svg>;
}
