import type { components } from "../../api/schema";
import { gameName } from "./gameName";
import "./lookedAt.css";

type Schemas = components["schemas"];
/** How far the next count of the same question looks: what the question route takes. */
export type LookChoice = Pick<Schemas["AskRequest"], "look" | "leave_out">;

const rounds = (count: number) => `${count} ${count === 1 ? "round" : "rounds"}`;

interface Props {
  answer: Schemas["Answer"];
  /** The open game's map. */
  mapName: string | null;
  /** How the answer on screen was asked for. */
  choice: LookChoice;
  /** Asks the same question again, looking this far. Left out while an answer is on its way. */
  askAgain?: (choice: LookChoice) => void;
}

/** The strip above an answer that read more than the open game: each game read, which can be taken out. */
export function LookedAt({ answer, mapName, choice, askAgain }: Props) {
  const games = answer.looked_at ?? [];
  if (!games.some(({ this_game }) => !this_game)) return null;
  return (
    <div className="looked-at">
      <span aria-hidden="true">Looked at</span>
      <ul aria-label="Looked at">
        {games.map(({ game, opponent, this_game, weaker, round_count, problem }, index) => {
          const id = game.game_id;
          const name = gameName(game, mapName, opponent, this_game);
          return (
            <li key={id ?? index} data-weaker={weaker || undefined}>
              <span>
                {name}{weaker && " (weaker evidence)"}
                <small>{typeof round_count === "number" ? rounds(round_count) : problem ?? "could not be read"}</small>
              </span>
              {!this_game && id && (
                <button type="button" aria-label={`Leave out ${name}`} disabled={!askAgain}
                  onClick={() => askAgain?.({ ...choice, leave_out: [...choice.leave_out ?? [], id] })}>
                  <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" /></svg>
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {/* A team that isn't in the open game has no rounds to narrow back to. */}
      {games.some(({ this_game }) => this_game) && (
        <button type="button" className="button-quiet button-small ask-button" disabled={!askAgain}
          onClick={() => askAgain?.({ ...choice, look: "this_game" })}>This game only</button>
      )}
    </div>
  );
}

/** What an answer did not read, each with a button to read it when it can be. */
export function NotLookedAt({ answer, choice, askAgain }: Omit<Props, "mapName">) {
  const left = answer.not_looked_at ?? [];
  if (!left.length) return null;
  return (
    <ul className="not-looked-at" aria-label="Not looked at">
      {left.map(({ kind, text, look }) => {
        const removed = kind === "removed";
        return (
          <li key={kind}>
            <span>Not looked at: {text}</span>
            {(look || removed) && (
              <button type="button" className="button-quiet button-small ask-button" disabled={!askAgain}
                onClick={() => askAgain?.(removed ? { ...choice, leave_out: [] } : { ...choice, look })}>
                {removed ? "Put back" : kind === "other_maps" ? "Include - weaker evidence" : "Include"}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
