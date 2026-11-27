import { useEffect, useId, useRef, useState } from "react";
import type { MatchTimeline } from "@/contract/match-timeline";
import { useAppStore } from "@/store";
import type { PlaybackLayerToggle } from "@/store/playbackSlice";
import { SIDE_COLORS, SIDE_LABELS } from "../layer/sideColors";
import { sideOfTeam } from "../engine/roundIndex";
import styles from "./TimelineStrip.module.css";

const TOGGLES: readonly { key: PlaybackLayerToggle; label: string }[] = [
  { key: "showCasts", label: "Ability casts" },
  { key: "showKills", label: "Kills" },
  { key: "showSpike", label: "Plant and defuse" },
  { key: "showPlayerLabels", label: "Player names" },
  { key: "showTrails", label: "Movement trails" },
];

/** What the map shows. A popover above the strip, so opening it never changes the strip's height. */
export function ViewOptions({ match }: { match: MatchTimeline }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  const roundIndex = useAppStore((s) => s.roundIndex);
  const hiddenTeamIds = useAppStore((s) => s.hiddenTeamIds);
  const autoAdvance = useAppStore((s) => s.autoAdvance);
  const toggles = useAppStore((s) => s);
  const { setTeamVisible, setPlaybackToggle, setAutoAdvance } = useAppStore.getState();
  const round = match.rounds[roundIndex];

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className={styles.options} ref={root}>
      <button
        type="button"
        className={`${styles.textButton} ${open ? styles.textButtonActive : ""}`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
      >
        Show
        <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
          <path
            d="m2.5 7.5 3.5-3.5 3.5 3.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {open ? (
        <div className={styles.popover} id={id} role="group" aria-label="What the map shows">
          <p className={styles.popoverTitle}>Teams</p>
          {match.teams.map((team) => {
            const side = round ? sideOfTeam(round, team.id) : "attacker";
            return (
              <label key={team.id} className={styles.option}>
                <input
                  type="checkbox"
                  checked={!hiddenTeamIds.includes(team.id)}
                  onChange={(event) => setTeamVisible(team.id, event.target.checked)}
                />
                <span
                  className={styles.swatch}
                  style={{ background: SIDE_COLORS[side] }}
                  aria-hidden="true"
                />
                <span>
                  {team.name}{" "}
                  <span className={styles.optionHint}>({SIDE_LABELS[side].toLowerCase()} this round)</span>
                </span>
              </label>
            );
          })}
          <p className={styles.popoverTitle}>On the map</p>
          {TOGGLES.map(({ key, label }) => (
            <label key={key} className={styles.option}>
              <input
                type="checkbox"
                checked={toggles[key]}
                onChange={(event) => setPlaybackToggle(key, event.target.checked)}
              />
              <span>{label}</span>
            </label>
          ))}
          <p className={styles.popoverTitle}>Rounds</p>
          <label className={styles.option}>
            <input
              type="checkbox"
              checked={autoAdvance}
              onChange={(event) => setAutoAdvance(event.target.checked)}
            />
            <span>Start the next round automatically</span>
          </label>
        </div>
      ) : null}
    </div>
  );
}
