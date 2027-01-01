import type { MapKeyEntry } from "./MapKey";
import { mapColours, toxicColours } from "./mapTheme";

/** The entries that apply: a list can hold `false` for a mark that is not on the map. */
export const keyList = (entries: readonly (MapKeyEntry | false)[]) =>
  entries.filter((entry): entry is MapKeyEntry => entry !== false);

const ink = "var(--color-ink)";
const wall = toxicColours.line;
const floor = mapColours.floor;

/** The drawings of the marks, which follow the map's own: the same colours and shapes, smaller. */
export const keySamples = {
  team: (team: "coach" | "opponent") =>
    <circle cx="12" cy="12" r="8" stroke={`var(--color-team-${team})`} strokeWidth="3" />,
  // Seventy of a hundred: the bright part starts at the top, as on the face.
  health: <>
    <circle cx="12" cy="12" r="8" stroke={ink} strokeWidth="3" opacity=".3" />
    <circle cx="12" cy="12" r="8" stroke={ink} strokeWidth="3" strokeLinecap="butt" pathLength="100"
      strokeDasharray="70 100" transform="rotate(-90 12 12)" />
  </>,
  death: <>
    <path d="M6 6L18 18M18 6L6 18" stroke={floor} strokeWidth="5" />
    <path d="M6 6L18 18M18 6L6 18" stroke={ink} strokeWidth="3" />
  </>,
  tag: (dashed: boolean) => <>
    <rect x="2" y="6" width="20" height="12" rx="3" fill={floor} stroke={ink} strokeWidth="2"
      strokeDasharray={dashed ? "3 2.5" : undefined} />
    <circle cx="8" cy="12" r="2.5" fill={ink} stroke="none" />
    <path d="M13 12h6" stroke={ink} strokeWidth="2" />
  </>,
  turret: <>
    <path d="M5 12L18 3Q24 12 18 21Z" fill={ink} fillOpacity=".26" stroke={ink} strokeWidth="1.5" />
    <rect x="1" y="8" width="8" height="8" rx="2" fill={floor} stroke={ink} strokeWidth="1.5" />
  </>,
  sentFrom: <circle cx="12" cy="12" r="7.5" fill={floor} stroke={wall} strokeWidth="2.5" />,
  aim: <>
    <path d="M2 12h20" stroke={toxicColours.edge} strokeWidth="5" opacity=".75" />
    <path d="M2 12h20" stroke={wall} strokeWidth="2.5" />
    <path d="M14 7l5 5-5 5" stroke={toxicColours.chevron} strokeWidth="2" />
  </>,
  estimated: <>
    <path d="M3 18C8 18 9 7 19 7" stroke={ink} strokeWidth="2" strokeDasharray="3 3" />
    <circle cx="20" cy="7" r="2.2" fill={ink} stroke="none" />
  </>,
  lastSpot: <>
    <path d="M4 17l7-5" stroke={ink} strokeWidth="2" opacity=".5" />
    <circle cx="4" cy="17" r="2.5" fill={ink} stroke="none" opacity=".5" />
    <circle cx="12" cy="12" r="3.5" fill={ink} stroke="none" />
  </>,
  ring: <>
    <circle cx="12" cy="12" r="4" fill={ink} stroke="none" />
    <circle cx="12" cy="12" r="9" stroke={ink} strokeWidth="1.5" opacity=".6" />
  </>,
  movingThisWay: <>
    <circle cx="10" cy="12" r="7" stroke="var(--color-team-coach)" strokeWidth="2.5" />
    <polygon points="23,12 16,8 16,16" fill="var(--color-team-coach)" stroke={floor} strokeWidth="1.2" />
  </>,
  travel: <polygon points="3,12 21,3 21,21" fill="var(--color-team-coach)" fillOpacity=".5" stroke="none" />,
};
