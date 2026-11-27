import type { ReactNode } from "react";

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 20 20"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function ArrowIcon() {
  return (
    <Icon>
      <path d="M4 16 15.5 4.5" />
      <path d="M8.5 4.5h7v7" />
    </Icon>
  );
}

export function LineIcon() {
  return (
    <Icon>
      <path d="M4 16 16 4" />
    </Icon>
  );
}

export function PenIcon() {
  return (
    <Icon>
      <path d="M3.5 13c2-5 3.5-6 5-4s1.5 4 3.5 2.5 2.5-5 4.5-6" />
    </Icon>
  );
}

export function RectIcon() {
  return (
    <Icon>
      <rect x="3.5" y="5" width="13" height="10" rx="1.5" />
    </Icon>
  );
}

export function CircleIcon() {
  return (
    <Icon>
      <circle cx="10" cy="10" r="6.5" />
    </Icon>
  );
}

export function NoteIcon() {
  return (
    <Icon>
      <path d="M5 5.5V4h10v1.5M10 4v12M8 16h4" />
    </Icon>
  );
}

export function EraserIcon() {
  return (
    <Icon>
      <path d="m11.5 4.5 4 4-7 7H5.8L4 13.7a1.5 1.5 0 0 1 0-2.1l7.5-7.1Z" />
      <path d="m8 8 4 4M9 16.5h7" />
    </Icon>
  );
}
