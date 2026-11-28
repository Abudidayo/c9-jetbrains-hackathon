/** Small line icons in the same style as the rest of the app (16 px, 1.4 stroke, currentColor). */
function Icon({ children }: { children: React.ReactNode }) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true">
      {children}
    </svg>
  );
}

export const PinIcon = () => (
  <Icon>
    <path
      d="M8 14.2 4.1 8.6a4.4 4.4 0 1 1 7.8 0L8 14.2Z"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
    />
    <circle cx="8" cy="6.4" r="1.5" fill="currentColor" />
  </Icon>
);

export const PinFilledIcon = () => (
  <Icon>
    <path
      d="M8 14.2 4.1 8.6a4.4 4.4 0 1 1 7.8 0L8 14.2Z"
      fill="currentColor"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
    />
    <circle cx="8" cy="6.4" r="1.5" fill="var(--pin-hole, #11151c)" />
  </Icon>
);

export const CopyMomentIcon = () => (
  <Icon>
    <circle cx="5.2" cy="5.2" r="2.3" stroke="currentColor" strokeWidth="1.4" />
    <circle cx="10.8" cy="10.8" r="2.3" stroke="currentColor" strokeWidth="1.4" />
    <path d="M10.8 3v3.4M9.1 4.7h3.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </Icon>
);

export const JumpIcon = () => (
  <Icon>
    <path
      d="M2.5 8h9M8.5 4.5 12 8l-3.5 3.5"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path d="M13.5 3.5v9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </Icon>
);

export const EditIcon = () => (
  <Icon>
    <path
      d="M3 13h2.4l7-7a1.5 1.5 0 0 0-2.4-2.4l-7 7L3 13Z"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
    />
  </Icon>
);

export const TrashIcon = () => (
  <Icon>
    <path
      d="M3.5 4.5h9M6.5 4.5v-1h3v1M5 4.5l.5 8h5l.5-8"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Icon>
);

export const ChevronIcon = () => (
  <Icon>
    <path d="m4.5 6.5 3.5 3.5 3.5-3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </Icon>
);
