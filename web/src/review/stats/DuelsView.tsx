import { useEffect, type CSSProperties } from "react";
import { LoadingPlaceholder } from "../../LoadingPlaceholder";
import type { components } from "../../api/schema";
import { agentDisplayName, agentPortraitUrl } from "../../map";
import { buildDuelsGrid, pairIn, watchSeconds, type Cell, type Contender, type DuelsGrid, type Fight } from "./duelsGrid";
import { PartCamera } from "../snapshot/PartCamera";
import { snapshotPart } from "../snapshot/snapshotParts";
import { TeamName } from "../TeamName";
import type { TeamColours } from "../useCoachTeam";
import { StatsLoadError } from "./StatsLoadError";
import { statsViewport } from "./statsViewport";
import type { StatsViewProps } from "./useStatsState";

type Team = components["schemas"]["Team"];
type Watch = StatsViewProps["watch"];
type Side = "coach" | "opponent";

const excludedRoundReason = {
  times_unusable: "some event times were missing or out of order",
  no_timeline: "no recording of what happened",
  no_opposing_players: "no opposing players found",
} as const;

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const playerName = (player: Contender) => player.name?.trim() || "Unknown player";
const teamName = (team: Team) => team.name?.trim() || "Team unknown";

function clock(seconds: number | null) {
  if (seconds === null) return "Time unknown";
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function cellText(cell: Cell) {
  if (cell.kind === "fights") return `${cell.rowWins} - ${cell.colWins}`;
  return cell.reason === "never_met" ? "No fights" : "No data";
}

/**
 * What this pair was counted over, when that is not what the whole game was counted over. The game's own scope is in the
 * caption, so a cell only repeats it when its pair played fewer of the counted rounds together.
 */
function ownScope(cell: Cell, grid: DuelsGrid) {
  if (cell.roundsCounted === grid.roundsCounted) return null;
  if (cell.roundsCounted) return `of ${plural(cell.roundsCounted, "round")}`;
  return grid.excludedRounds.length ? "no shared round counted" : "no shared round";
}

function missingExplanation(cell: Extract<Cell, { kind: "missing" }>, row: Contender, col: Contender, roundsLeftOut: boolean) {
  if (cell.reason === "never_met" && cell.roundsCounted) {
    return `No fight between ${playerName(row)} and ${playerName(col)} was recorded in the ${plural(cell.roundsCounted, "round")} they both played.`;
  }
  const scope = roundsLeftOut ? "None of the rounds counted" : "No round";
  return `${scope} recorded both ${playerName(row)} and ${playerName(col)}, so there is nothing to count.`;
}

function countedOver(cell: Cell) {
  return cell.roundsCounted
    ? `counted over the ${plural(cell.roundsCounted, "round")} they both played`
    : "counted over no rounds";
}

function cellLead(cell: Cell) {
  if (cell.kind === "missing") return "missing";
  if (cell.rowWins === cell.colWins) return "even";
  return cell.rowWins > cell.colWins ? "coach" : "opponent";
}

// The name starts with the text on the button, so voice control can say what it sees.
function cellLabel(cell: Cell, row: Contender, col: Contender, scope: string | null, roundsLeftOut: boolean) {
  const who = `${[cellText(cell), scope].filter(Boolean).join(", ")}, ${playerName(row)} against ${playerName(col)}`;
  return cell.kind === "fights"
    ? `${who}: ${cell.rowWins} won, ${cell.colWins} lost, ${countedOver(cell)}`
    : `${who}: ${missingExplanation(cell, row, col, roundsLeftOut)}`;
}

/** The pair's name as a snapshot names it, as "bang vs neT". */
const pairName = (row: Contender, col: Contender) => `${playerName(row)} vs ${playerName(col)}`;

const agentName = (player: Contender) => agentDisplayName(player.agent) ?? "Agent unknown";

/**
 * A player's portrait, ringed in their team's colour as in the Replay's round panel (D-027), and their name. The face
 * says the agent, so the agent's name is only on hover and for screen readers.
 */
function PlayerLabel({ player, side, title }: { player: Contender; side: Side; title?: string }) {
  const portrait = agentPortraitUrl(player.agent);
  return (
    <span className="duels-player" data-ring={side} title={title}>
      {portrait && <img className="duels-portrait" src={portrait} alt="" />}
      <span>
        <b>{playerName(player)}</b>
        <span className="sr-only">, {agentName(player)}</span>
      </span>
    </span>
  );
}

/** The hover of a player's name: the name in full, which a narrow column cuts short, and the agent. */
const playerTitle = (player: Contender) => `${player.name?.trim() || player.missingName}, ${agentName(player)}`;

/**
 * A player's face in a fight row: the agent's portrait, or the first letter of the name without one, in a ring of
 * their team's colour. The player who died is greyed, and keeps their team's ring.
 */
function Face({ player, role, side }: { player: Contender | undefined; role: "killer" | "victim"; side: Side }) {
  const portrait = player && agentPortraitUrl(player.agent);
  const name = player ? playerName(player) : "Unknown player";
  return (
    <span className="duels-face" data-role={role} data-ring={side} aria-hidden="true">
      {portrait ? <img src={portrait} alt="" /> : name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** The board's play button. The name says which round and time it opens, and a tag says "Watch" on hover. */
function PlayButton({ label, title, onClick }: { label: string; title?: string; onClick: () => void }) {
  function fitTip(button: HTMLButtonElement) {
    const tip = button.querySelector<HTMLElement>(".duels-watch-tip");
    if (!tip) return;
    const { bottom } = statsViewport(button);
    const box = button.getBoundingClientRect();
    tip.toggleAttribute("data-above", box.bottom + 6 + (tip.offsetHeight || box.height) > bottom);
  }

  return (
    <button type="button" className="duels-watch" aria-label={label} title={title} onClick={onClick}
      onPointerEnter={(event) => fitTip(event.currentTarget)} onFocus={(event) => fitTip(event.currentTarget)}>
      <svg width="10" height="11" viewBox="0 0 20 22" aria-hidden="true"><path d="M3 2l15 9-15 9z" fill="currentColor" /></svg>
      {!title && <span className="duels-watch-tip popup-surface" aria-hidden="true">Watch</span>}
    </button>
  );
}

/**
 * The pair's fights as the board lists them: the round, the time, the killer's face ringed in their team's colour, the
 * player who died, greyed, "X killed Y" and a play button. The data doesn't record the gun that made a kill, so the
 * row has no gun picture.
 */
function FightList({ fights, row, col, watch }: { fights: Fight[]; row: Contender; col: Contender; watch: Watch }) {
  const byId = new Map([row, col].map((player) => [player.id, player]));
  const sideOf = (id: string): Side => (id === row.id ? "coach" : "opponent");
  const nameOf = (id: string) => {
    const player = byId.get(id);
    return player ? playerName(player) : "Unknown player";
  };
  return (
    <ul className="duels-fights">
      {fights.map((fight) => (
        <li key={`${fight.roundNumber}-${fight.seconds}-${fight.killerId}-${fight.victimId}`}
          data-killer={sideOf(fight.killerId)}>
          <span className="duels-round"><span aria-hidden="true">R{fight.roundNumber}</span><span className="sr-only">Round {fight.roundNumber}</span></span>
          <span className="duels-time">{clock(fight.seconds)}</span>
          <Face player={byId.get(fight.killerId)} role="killer" side={sideOf(fight.killerId)} />
          <Face player={byId.get(fight.victimId)} role="victim" side={sideOf(fight.victimId)} />
          {/* Cut short in a narrow pane, so the hover gives it in full. */}
          <span className="duels-kill" title={`${nameOf(fight.killerId)} killed ${nameOf(fight.victimId)}`}>
            {nameOf(fight.killerId)} killed {nameOf(fight.victimId)}
          </span>
          {fight.seconds === null ? (
            <PlayButton label={`Watch round ${fight.roundNumber} from the start`}
              title="The start of this round was not recorded, so the Replay opens at the start of the round."
              onClick={() => watch(fight.roundNumber, 0)} />
          ) : (
            <PlayButton label={`Watch round ${fight.roundNumber}, ${clock(fight.seconds)}`}
              onClick={() => watch(fight.roundNumber, watchSeconds(fight))} />
          )}
        </li>
      ))}
      {!fights.length && <li className="duels-none">No fights to list.</li>}
    </ul>
  );
}

function DuelsGridView({ grid, state, caption, watch, coachTeam, opponentTeam }: {
  grid: DuelsGrid; state: StatsViewProps["state"]; caption: string; watch: Watch; coachTeam: Team; opponentTeam: Team;
}) {
  const colours: TeamColours = new Map([[coachTeam.id, "coach"], [opponentTeam.id, "opponent"]]);
  const roundsLeftOut = grid.excludedRounds.length > 0;
  const { setOpenPair: setSelected, setPointedPair: point } = state;
  // A cell pointed at when the grid goes away is not pointed at any more when the coach comes back.
  useEffect(() => () => point(undefined), [point]);
  const { row, col } = pairIn(grid, state.openPair) ?? {};
  const open = row && col ? grid.cell(row, col) : undefined;
  const selected = row && col && { row: row.id, col: col.id };
  const highlighted = state.pointedPair ?? selected;

  return (
    <>
      {/* The whole grid fits the panel, five players a side, so it never scrolls. */}
      <div className="duels-scroll">
        <table className="duels-grid" style={{ "--duels-cols": grid.cols.length } as CSSProperties}>
          <caption className="sr-only">{caption}</caption>
          <colgroup>
            <col />
            {grid.cols.map((player) => <col key={player.id} className="duels-col" />)}
          </colgroup>
          {/* A name cut short by the narrow column is given in full on hover. */}
          <thead>
            {/* Each team is named once, over its players: the coach's team over the names down the side, the opponent
                over the columns. The name carries the team's colour, as the Replay's team headings do. */}
            <tr>
              <th scope="col" className="duels-team-head duels-corner" data-team="coach">
                <TeamName team={coachTeam} colours={colours} />
              </th>
              <th scope="colgroup" colSpan={grid.cols.length} className="duels-team-head" data-team="opponent">
                <TeamName team={opponentTeam} colours={colours} />
              </th>
            </tr>
            <tr>
              <td />
              {grid.cols.map((player) => (
                <th key={player.id} scope="col" data-team="opponent" data-active={highlighted?.col === player.id || undefined} title={playerTitle(player)}>
                  <PlayerLabel player={player} side="opponent" />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grid.rows.map((rowPlayer) => (
              <tr key={rowPlayer.id}>
                <th scope="row" data-team="coach" data-active={highlighted?.row === rowPlayer.id || undefined} title={playerTitle(rowPlayer)}>
                  <PlayerLabel player={rowPlayer} side="coach" />
                </th>
                {grid.cols.map((colPlayer) => {
                  const cell = grid.cell(rowPlayer, colPlayer);
                  const on = selected?.row === rowPlayer.id && selected.col === colPlayer.id;
                  const scope = ownScope(cell, grid);
                  const pair = { part: "duel" as const, row: rowPlayer.id, col: colPlayer.id, name: pairName(rowPlayer, colPlayer) };
                  return (
                    <td key={colPlayer.id} {...snapshotPart(pair, `Duels: ${pair.name}`)}>
                      <button type="button" className="duels-cell" data-lead={cellLead(cell)}
                        data-active={highlighted?.row === rowPlayer.id && highlighted.col === colPlayer.id || undefined}
                        aria-expanded={on} aria-controls={on ? "duels-open" : undefined}
                        aria-label={cellLabel(cell, rowPlayer, colPlayer, scope, roundsLeftOut)}
                        title={cell.kind === "missing" ? missingExplanation(cell, rowPlayer, colPlayer, roundsLeftOut) : undefined}
                        onClick={() => setSelected(on ? undefined : { row: rowPlayer.id, col: colPlayer.id })}
                        onPointerEnter={() => point({ row: rowPlayer.id, col: colPlayer.id })} onPointerLeave={() => point(undefined)}
                        onFocus={() => point({ row: rowPlayer.id, col: colPlayer.id })} onBlur={() => point(undefined)}>
                        <span className="duels-score">{cellText(cell)}</span>
                        {scope && <>{" "}<small className="duels-of">{scope}</small></>}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="sr-only" role="status">
        {row && col && open
          ? `${playerName(row)} vs ${playerName(col)}: ${open.kind === "fights"
            ? `${plural(open.fights.length, "fight")} listed below the grid.`
            : missingExplanation(open, row, col, roundsLeftOut)}`
          : ""}
      </p>
      {row && col && open && (
        <section id="duels-open" className="duels-open" aria-labelledby="duels-open-title"
          {...snapshotPart({ part: "duel", row: row.id, col: col.id, name: pairName(row, col) }, `Duels: ${pairName(row, col)}`)}>
          <div className="duels-open-head">
            {/* The board's small heading. A pair that played fewer rounds together than the game counted says so, as
                its cell does. */}
            <h3 id="duels-open-title">
              {pairName(row, col)}
              {open.kind === "fights" && ` - ${[plural(open.fights.length, "fight"), ownScope(open, grid)].filter(Boolean).join(" ")}`}
            </h3>
            {/* On the pair's own heading, not on the cell: a corner of a cell would cover its neighbour's score. */}
            <PartCamera target={{ part: "duel", row: row.id, col: col.id, name: pairName(row, col) }}
              label={`Duels: ${pairName(row, col)}`} className="duels-open-camera" />
          </div>
          {/* The won - lost is on the cell above. Screen readers also hear it here, with what it was counted over. */}
          {open.kind === "fights"
            ? <p className="sr-only">{`${open.rowWins} won, ${open.colWins} lost, ${countedOver(open)}.`}</p>
            : <p className="duels-scope">{missingExplanation(open, row, col, roundsLeftOut)}</p>}
          {open.kind === "fights" && <FightList fights={open.fights} row={row} col={col} watch={watch} />}
        </section>
      )}
    </>
  );
}

function notesFor(grid: DuelsGrid) {
  const parts: string[] = [];
  for (const player of grid.onBothTeams) {
    parts.push(`${playerName(player)} is listed on both teams, so their fights are not shown.`);
  }
  const byReason = Object.entries(excludedRoundReason).map(([reason, text]) => ({
    text,
    numbers: grid.excludedRounds.filter((round) => round.reason === reason).map((round) => round.round_number),
  })).filter((group) => group.numbers.length);
  for (const { text, numbers } of byReason) {
    parts.push(`${numbers.length === 1 ? "Round" : "Rounds"} ${numbers.join(", ")} left out: ${text}.`);
  }
  if (grid.excludedKillRounds.length) {
    const byRound = new Map<number, number>();
    // zero-ok: a tally of the kills listed, so a round starts at none until its first kill is counted.
    for (const round of grid.excludedKillRounds) byRound.set(round, (byRound.get(round) ?? 0) + 1);
    const where = [...byRound].sort(([a], [b]) => a - b);
    const reason = "because a player's team could not be confirmed";
    parts.push(where.length === 1
      ? `${plural(where[0][1], "kill")} in round ${where[0][0]} left out ${reason}.`
      : `${plural(grid.excludedKillRounds.length, "kill")} left out ${reason}: ${
        where.map(([round, count]) => `${count} in round ${round}`).join(", ")}.`);
  }
  return parts;
}

export function DuelsView({ gameId, rounds, coachTeam, opponentTeam, watch, state }: StatsViewProps) {
  const { loading, error, data } = state.duels;

  if (error) return <StatsLoadError message={error.message} retry={state.retryDuels} />;
  if (loading) return <LoadingPlaceholder label="Loading fights..." variant="rows" />;
  if (!coachTeam || !opponentTeam) return <p>Both teams are needed to show fights.</p>;

  const grid = buildDuelsGrid(data, rounds, gameId, coachTeam.id, opponentTeam.id);
  const notes = notesFor(grid);
  const coachName = teamName(coachTeam);
  const opponentName = teamName(opponentTeam);
  const table = { part: "duels_table" as const, name: `${coachName} vs ${opponentName}` };
  return (
    <div className="duels" {...snapshotPart(table, "Duels: the whole table")}>
      {/* What the fights were counted over, in a few words. The teams are named over their players. */}
      <p className="duels-sub">
        Fights won - lost, {grid.roundsCounted ? plural(grid.roundsCounted, "round") : "no rounds counted"}
      </p>
      {grid.rows.length && grid.cols.length
        ? <DuelsGridView grid={grid} state={state} watch={watch} coachTeam={coachTeam} opponentTeam={opponentTeam}
            caption={`Fights won - lost. ${coachName} down the side, ${opponentName} across the top.`} />
        : <p>The players on each team were not recorded for this game.</p>}
      {notes.length > 0 && <ul className="duels-notes">{notes.map((note) => <li key={note}>{note}</li>)}</ul>}
    </div>
  );
}

// A snapshot shows the first fights of the pair, and says how many more there are.
const CARD_FIGHTS = 4;

/** One pair of players as a snapshot shows it: who, the score, and their first fights. */
export function DuelCard({ grid, rowId, colId }: { grid: DuelsGrid; rowId: string; colId: string }) {
  const { row, col } = pairIn(grid, { row: rowId, col: colId }) ?? {};
  if (!row || !col) return <p className="snapshot-missing">These two players are not in this game's fights any more.</p>;
  const cell = grid.cell(row, col);
  const fights = cell.kind === "fights" ? cell.fights : [];
  const more = fights.length - CARD_FIGHTS;
  return (
    <div className="duel-card">
      <div className="duel-card-head">
        <PlayerLabel player={row} side="coach" title={playerTitle(row)} />
        <b className="duel-card-score" data-lead={cellLead(cell)}>{cellText(cell)}</b>
        <PlayerLabel player={col} side="opponent" title={playerTitle(col)} />
      </div>
      {cell.kind === "fights" ? (
        <ul className="duel-card-fights">
          {fights.slice(0, CARD_FIGHTS).map((fight) => (
            <li key={`${fight.roundNumber}-${fight.seconds}-${fight.killerId}-${fight.victimId}`}>
              <span className="duels-round">Round {fight.roundNumber}</span>
              <span className="duels-time">{clock(fight.seconds)}</span>
              <span className="duels-kill">
                <b data-team={fight.killerId === row.id ? "coach" : "opponent"}>
                  {playerName(fight.killerId === row.id ? row : col)}
                </b>
                {" killed "}
                <b data-team={fight.victimId === row.id ? "coach" : "opponent"}>
                  {playerName(fight.victimId === row.id ? row : col)}
                </b>
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="duel-card-none">{missingExplanation(cell, row, col, grid.excludedRounds.length > 0)}</p>}
      {more > 0 && <p className="duel-card-more">+ {plural(more, "more fight")}</p>}
      <p className="duel-card-scope">Fights won - lost, {countedOver(cell)}.</p>
    </div>
  );
}
