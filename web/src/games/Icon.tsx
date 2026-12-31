// The app's line icons: a 16px grid with a 1.5px stroke. They never carry meaning alone, so they are hidden from
// screen readers and the control beside them says what it does.
const paths = {
  team: "M8.5 13.5c-.4-2.2-2-3.5-4-3.5s-3.6 1.3-4 3.5M4.5 8a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5zM15.5 13.5c-.4-2.2-2-3.5-4-3.5-1 0-1.9.3-2.6.9M11.5 8a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5z",
  library: "M2.5 2.5h3v11h-3zM6.5 2.5h3v11h-3zM10.6 3.2l2.6-.7 2.3 10.4-2.6.7z",
  search: "M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.3 10.3 14 14",
  sliders: "M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6M10 6a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM6 13a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z",
  grid: "M2.5 2.5h4.5v4.5H2.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zM9 9h4.5v4.5H9z",
  chevron: "M4 6l4 4 4-4",
  close: "M4 4l8 8M12 4l-8 8",
  plus: "M8 3v10M3 8h10",
};

export type IconName = keyof typeof paths;

export function Icon({ name, size = 16, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      className={className} width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor"
      strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
