import type { MouseEvent } from "react";
import { Link } from "react-router-dom";
import type { Answer } from "../../api/client";
import type { Mark } from "../homie/HomieMarks";
import type { SnapshotView } from "../snapshot/snapshotView";
import { roundAddress } from "../useRoundPlayback";
import { gameName } from "./gameName";
import { LookedAt, NotLookedAt, type LookChoice } from "./LookedAt";
import { MarksCrop } from "./MarksCrop";

type Fact = NonNullable<Answer["claims"]>[number];
type Tick = Fact["ticks"][number];
/** Opens a round in Replay: of the open game, or of the other game named. */
type OpenRound = (roundNumber: number, seconds: number | null, otherGameId?: string) => void;

const rounds = (count: number) => `${count} ${count === 1 ? "round" : "rounds"}`;
// Nothing on the map and no panel to open, such as an ability order: it is only told in the chat.
const chatOnly = ({ view, marks }: Fact) => !view && marks.length === 0;
/** Which games these rounds are from, seen from the open one. */
function gamesOf(ticks: Tick[], gameId: string) {
  const games = new Set(ticks.map(tick => tick.game_id));
  return games.size > 1 ? `${games.size} games` : games.size === 0 || games.has(gameId) ? "this game" : "another game";
}
/** What a fact was counted over, with the games when it isn't this one alone, and each part left out with its reason. */
function countedLines({ out_of, ticks, counted_over, not_counted }: Fact, gameId: string) {
  const games = gamesOf(ticks, gameId);
  return [`Counted over ${rounds(out_of)}${games === "this game" ? "" : ` in ${games}`}: ${counted_over}.`, ...not_counted];
}

/** What a fact's arrows and rings are, which its drawing can't say: never where an ability landed, nor every use of it. */
function castLine(marks: Mark[]) {
  const uses = marks.filter(({ shows, kind }) => shows === "cast" && kind !== "Text").length;
  return uses > 0 && `Drawn here: ${uses === 1 ? "1 use," : `${uses} uses, each`} from where the player stood, not where it landed.`;
}

/**
 * One tick for each round, filled when what the fact says happened in it. It opens the round in Replay. A round of
 * another game is a link to that game's review, and each game's ticks stand a little apart from the one before.
 */
function RoundTicks({ ticks, label, game = "in another game", gameId, openRound }: {
  ticks: Tick[]; label: string; game?: string; gameId: string; openRound: OpenRound;
}) {
  function openOther(event: MouseEvent, { game_id, round_number, seconds }: Tick) {
    // The browser opens a new tab or window by itself. The coach hasn't left this game then.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openRound(round_number, seconds ?? null, game_id);
  }
  return (
    <ol className="ask-ticks" aria-label={label}>
      {ticks.map((tick, index) => {
        const { game_id, round_number, found, seconds } = tick;
        const name = `Round ${round_number}: ${found ? "yes" : "no"}`;
        return (
          <li key={`${game_id} ${round_number}`} data-next-game={(index > 0 && ticks[index - 1].game_id !== game_id) || undefined}>
            {game_id === gameId ? (
              <button type="button" className="ask-tick" data-found={found || undefined} aria-label={name}
                title={`Open round ${round_number} in Replay`} onClick={() => openRound(round_number, seconds ?? null)}>
                {round_number}
              </button>
            ) : (
              <Link className="ask-tick" data-found={found || undefined} aria-label={`${name}, ${game}`}
                title={`Open round ${round_number} of ${game === "in another game" ? "another game" : `the game ${game}`} in Replay`}
                to={roundAddress(game_id, round_number, seconds ?? null)} onClick={event => openOther(event, tick)}>
                {round_number}
              </Link>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** The ticks of a fact about other games, with each game named beside its own rounds. */
function GameTicks({ fact: { scope, ticks }, gameId, mapName, openRound }: {
  fact: Fact; gameId: string; mapName: string | null; openRound: OpenRound;
}) {
  return scope?.games.map(game => {
    const name = gameName(game, mapName, scope.opponent, game.game_id === gameId);
    return (
      <div key={game.game_id} className="ask-game-ticks">
        <span>{name}</span>
        <RoundTicks ticks={ticks.filter(tick => tick.game_id === game.game_id)} label={`Rounds counted, ${name}`} game={name}
          gameId={gameId} openRound={openRound} />
      </div>
    );
  });
}

function FactItem({ fact, next, gameId, mapName, openRound, openView }: {
  fact: Fact; next: Fact | undefined; gameId: string; mapName: string | null; openRound: OpenRound;
  openView: (view: SnapshotView) => void;
}) {
  const { view, marks, ticks, scope } = fact;
  const wider = Boolean(scope && !scope.this_game);
  const chat = chatOnly(fact);
  const found = ticks.filter(tick => tick.found);
  const counted = countedLines(fact, gameId);
  const casts = castLine(marks);
  // Lines in the chat counted the same way, such as one for each player, say so once, under the last of them.
  const saidNext = chat && next && chatOnly(next) && countedLines(next, gameId).join() === counted.join();
  return (
    <li className="ask-fact" data-chat={chat || undefined}>
      {marks.length > 0 && <MarksCrop marks={marks} mapName={mapName} />}
      <div className="ask-fact-words">
        {wider && <GameTicks fact={fact} gameId={gameId} mapName={mapName} openRound={openRound} />}
        {!wider && !chat && <RoundTicks ticks={ticks} label="Rounds counted" gameId={gameId} openRound={openRound} />}
        <p className="ask-fact-text">{fact.text}</p>
        {!wider && chat && (found.length > 0
          ? <RoundTicks ticks={found} label="Rounds it happened in" gameId={gameId} openRound={openRound} />
          : <RoundTicks ticks={ticks} label="Rounds counted" gameId={gameId} openRound={openRound} />)}
        {!saidNext && counted.map(line => <p key={line} className="ask-counted">{line}</p>)}
        {casts && <p className="ask-counted">{casts}</p>}
        {view && (
          <button type="button" className="ask-link" onClick={() => openView(view)}>Open in {fact.opens_in}</button>
        )}
      </div>
    </li>
  );
}

/** Where the options come from: the rounds behind the facts, each counted once, never a rate or a prediction. */
function basedOn(facts: Fact[], gameId: string) {
  const ticks = facts.flatMap(fact => fact.ticks);
  const counted = new Set(ticks.map(tick => `${tick.game_id} ${tick.round_number}`)).size;
  const over = new Set(facts.map(fact => fact.counted_over));
  // Facts counted over different rounds each say their own.
  return `Options, not predictions. Based on ${rounds(counted)} in ${gamesOf(ticks, gameId)}${over.size === 1 ? `: ${[...over][0]}` : ""}.`;
}

/**
 * Little homie's answer: the facts first, each with the rounds behind it, then the options. Its words and numbers are
 * the service's own. While `revealed` is under the number of facts, only the first ones show and the rest waits.
 */
export function HomieAnswer({ answer, gameId, mapName, revealed, busy, openRound, openView, ask, choice, askAgain, showOnMap }: {
  answer: Answer;
  gameId: string;
  mapName: string | null;
  revealed?: number;
  /** Little homie is working on a question, so the next one waits. */
  busy: boolean;
  openRound: OpenRound;
  openView: (view: SnapshotView) => void;
  ask: (question: string) => void;
  /** How far this answer was asked to look. */
  choice: LookChoice;
  /** Asks the same question again, looking this far. */
  askAgain: (choice: LookChoice) => void;
  showOnMap?: (marks: Mark[]) => void;
}) {
  const { title, claims = [], options = [], notes = [], message, item, ask_instead: instead } = answer;
  const shown = claims.slice(0, revealed);
  const complete = shown.length === claims.length;
  const look = { answer, choice, askAgain: busy ? undefined : askAgain };
  return (
    <div className="ask-reply">
      <LookedAt mapName={mapName} {...look} />
      {title && <h2 className="ask-reply-title">{title}</h2>}
      {message && <p className="ask-reply-message">{message}{item && ` Not recorded: ${item}.`}</p>}
      {shown.length > 0 && (
        <ol className="ask-facts">
          {shown.map((fact, index) => (
            <FactItem key={index} fact={fact} next={shown[index + 1]} gameId={gameId} mapName={mapName}
              openRound={openRound} openView={openView} />
          ))}
        </ol>
      )}
      {complete && (
        <>
          {notes.map(note => <p key={note} className="ask-counted">{note}</p>)}
          {answer.left_out && (
            <p className="ask-counted" title="Part of the answer didn't match the counted rounds, so it was left out.">
              Part left out: didn't match the rounds
            </p>
          )}
          {options.length > 0 && (
            <section className="ask-options" aria-label="Options to try">
              <h2>Options to try</h2>
              <ul>
                {options.map(({ agent, ability, text, plan = [], game_name: game, player_name: player }, index) => (
                  <li key={index}>
                    <p><b>{agent}</b> <span className="ask-option-ability">{ability}</span></p>
                    <p>{text}</p>
                    {game && <p className="ask-counted">If we played another agent: {player} played {agent} in {game}.</p>}
                    {plan.length > 0 && showOnMap && (
                      <button type="button" className="ask-link" aria-label={`Show on map: ${agent}, ${ability}`}
                        onClick={() => showOnMap(plan)}>Show on map</button>
                    )}
                  </li>
                ))}
              </ul>
              {claims.length > 0 && <p className="ask-counted">{basedOn(claims, gameId)}</p>}
            </section>
          )}
          <NotLookedAt {...look} />
          {instead && (
            <div className="ask-instead">
              <p>Try asking:</p>
              <button type="button" className="button-quiet button-small ask-button" disabled={busy} onClick={() => ask(instead)}>{instead}</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
