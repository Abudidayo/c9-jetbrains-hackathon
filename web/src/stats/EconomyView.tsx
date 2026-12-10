import { useCallback, type CSSProperties } from "react";
import { getEconomy } from "../api/client";
import type { components } from "../api/schema";
import { useApi } from "../api/useApi";
import { TeamName } from "../review/TeamName";
import type { TeamColours } from "../review/useCoachTeam";
import { chartTop, formatValue, kindNames, runs, sideName, type TeamBuy } from "./economy";
import "./economy.css";

type Game = components["schemas"]["Game"];
type Team = Game["teams"][number];
type Economy = components["schemas"]["Economy"];
type Colour = "coach" | "opponent";

export interface EconomyViewProps {
  game: Game;
  /** The coach's team. Cloud9 blue (D-027). The first team in the game is blue when this is unknown. */
  blueTeamId?: string;
  selectedRound?: number;
  onSelectRound: (roundNumber: number) => void;
}

interface Entry {
  team: Team;
  colour: Colour;
  buy?: TeamBuy;
}

function describe(entry: Entry) {
  const { buy } = entry;
  if (!buy) return "not recorded";
  const kind = buy.kind ? kindNames[buy.kind].toLowerCase() : null;
  if (buy.loadout_value === null) return kind ? `${kind}, value not recorded` : "not recorded";
  return kind ? `${formatValue(buy.loadout_value)}, ${kind}` : formatValue(buy.loadout_value);
}

function teamName(team: Team) {
  return team.name?.trim() || "Team unknown";
}

function Chart({ economy, teams, entriesByRound, rounds, top, selectedRound, onSelectRound }: {
  economy: Economy;
  teams: Omit<Entry, "buy">[];
  entriesByRound: Map<number, Entry[]>;
  rounds: number[];
  top: number;
  selectedRound?: number;
  onSelectRound: (roundNumber: number) => void;
}) {
  const { rule } = economy;
  const share = (value: number) => value / top;
  const y = (value: number) => 100 - share(value) * 100;
  const x = (index: number) => ((index + 0.5) / rounds.length) * 100;
  const ticks = [0, 1, 2, 3, 4].map((step) => (top / 4) * step);
  const zones = [
    { name: "Full buy", note: `from ${formatValue(rule.full_buy_from)}`, from: rule.full_buy_from, to: top },
    { name: "Half buy", note: `from ${formatValue(rule.half_buy_from)}`, from: rule.half_buy_from, to: rule.full_buy_from },
    { name: "Eco", note: `below ${formatValue(rule.half_buy_from)}`, from: 0, to: rule.half_buy_from },
  ];
  const halves = rounds.flatMap((number, index) => index > 0 && rule.pistol_rounds.includes(number) ? [index] : []);

  return (
    <>
    <ul className="economy-zones" aria-label="Shading on the chart">
      {zones.map((zone, index) => (
        <li key={zone.name} data-odd={index % 2 === 0 || undefined}><i aria-hidden="true" />{zone.name} <small>{zone.note}</small></li>
      ))}
    </ul>
    <div className="economy-scroll">
      <div className="economy-chart" style={{ "--rounds": rounds.length } as CSSProperties}>
        <div className="economy-axis" aria-hidden="true">
          {ticks.map((tick) => (
            <span key={tick} style={{ "--at": share(tick) } as CSSProperties}>{formatValue(tick)}</span>
          ))}
        </div>

        <div className="economy-plot">
          <svg className="economy-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {zones.map((zone, index) => (
              <rect key={zone.name} className="economy-band" data-odd={index % 2 === 0 || undefined}
                x={0} width={100} y={y(zone.to)} height={y(zone.from) - y(zone.to)} />
            ))}
            {ticks.slice(1).map((tick) => <line key={tick} className="economy-grid" x1={0} x2={100} y1={y(tick)} y2={y(tick)} />)}
            {[rule.half_buy_from, rule.full_buy_from].map((value) => (
              <line key={value} className="economy-threshold" x1={0} x2={100} y1={y(value)} y2={y(value)} />
            ))}
            {halves.map((index) => (
              <line key={index} className="economy-half" x1={(index / rounds.length) * 100} x2={(index / rounds.length) * 100} y1={0} y2={100} />
            ))}
            {teams.map(({ team, colour }) => runs(
              rounds.map((number, index) => ({ index, buy: entriesByRound.get(number)?.find((entry) => entry.team.id === team.id)?.buy })),
              (point) => point.buy?.loadout_value != null,
            ).filter((run) => run.length > 1).map((run) => (
              <polyline key={`${team.id}-${run[0].index}`} className="economy-line" data-team={colour}
                points={run.map((point) => `${x(point.index)},${y(point.buy!.loadout_value!)}`).join(" ")} />
            )))}
          </svg>

          <div className="economy-columns" role="group" aria-label="Choose a round">
            {rounds.map((number, index) => {
              const entries = entriesByRound.get(number) ?? [];
              const label = `Round ${number}. ${entries.map((entry) => `${teamName(entry.team)}: ${describe(entry)}`).join(". ")}.`;
              const pistol = rule.pistol_rounds.includes(number);
              const edge = index < 4 ? "start" : index >= rounds.length - 4 ? "end" : undefined;
              return (
                <button key={number} type="button" className="economy-round" aria-label={label}
                  aria-pressed={number === selectedRound} data-edge={edge}
                  onClick={() => onSelectRound(number)}>
                  <span className="economy-round-plot">
                    {pistol && <span className="economy-pistol">Pistol</span>}
                    {entries.map((entry) => entry.buy?.loadout_value != null && (
                      <span key={entry.team.id} className="economy-point" data-team={entry.colour}
                        style={{ "--at": share(entry.buy.loadout_value) } as CSSProperties} />
                    ))}
                  </span>
                  <span className="economy-round-number">{number}</span>
                  <span className="economy-tip" aria-hidden="true">
                    <b>Round {number}</b>
                    {entries.map((entry) => (
                      <span key={entry.team.id} className="economy-tip-row" data-team={entry.colour}>
                        <i />
                        <span>{teamName(entry.team)}</span>
                        <em>{describe(entry)}</em>
                      </span>
                    ))}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

      </div>
    </div>
    </>
  );
}

function TeamBlock({ entry, colours, round }: { entry: Entry; colours: TeamColours; round: number }) {
  const { team, buy } = entry;
  const side = sideName(buy?.side ?? null);
  return (
    <section className="economy-team" data-team={entry.colour} aria-label={`${teamName(team)} bought, round ${round}`}>
      <h4 className="economy-team-title">
        <TeamName team={team} colours={colours} /> <span>bought</span>
      </h4>
      {buy ? (
        <dl className="economy-facts">
          <dt>Side</dt>
          <dd title={buy.side === null ? "The side was not recorded for this round." : undefined}>{side ?? "Not recorded"}</dd>
          <dt>Kind of round</dt>
          <dd title={buy.kind === null ? buy.missing.kind : undefined}>
            {buy.kind ? kindNames[buy.kind] : "Not named"}
            {buy.kind === null && <small>{buy.missing.kind ?? "The kind could not be named."}</small>}
          </dd>
          <dt>Value bought</dt>
          <dd title={buy.loadout_value === null ? buy.missing.loadout_value : undefined}>
            {buy.loadout_value === null ? "Not recorded" : formatValue(buy.loadout_value)}
            {buy.loadout_value === null && <small>{buy.missing.loadout_value ?? "No value was recorded."}</small>}
          </dd>
          <dt>Credits left</dt>
          <dd title={buy.credits === null ? buy.missing.credits : undefined}>
            {buy.credits === null ? "Not recorded" : formatValue(buy.credits)}
            {buy.credits === null && <small>{buy.missing.credits ?? "No credit total was recorded."}</small>}
          </dd>
        </dl>
      ) : <p>Nothing was recorded for this team in round {round}.</p>}
      <p className="economy-players">
        <b>Player buys not recorded.</b> The match data has team totals only, so each player's weapon, armor and
        abilities are not shown.
      </p>
    </section>
  );
}

function EconomyBody({ economy, game, blueTeamId, selectedRound, onSelectRound }: EconomyViewProps & { economy: Economy }) {
  const { buys } = economy;
  if (!buys) return <p>{economy.missing.buys ?? "No round records were available for this game."}</p>;
  if (!buys.length) return <p>No rounds were recorded for this game.</p>;

  const blueTeam = game.teams.find((team) => team.id === blueTeamId) ?? game.teams[0];
  const colours: TeamColours = new Map(game.teams.map((team) => [team.id, team.id === blueTeam?.id ? "coach" : "opponent"]));
  const teams = game.teams.map((team) => ({ team, colour: colours.get(team.id) ?? "opponent" }));
  const rounds = [...new Set(buys.map((buy) => buy.round_number))].sort((a, b) => a - b);
  const entriesByRound = new Map(rounds.map((number) => [number, teams.map((entry): Entry => ({
    ...entry,
    buy: buys.find((buy) => buy.round_number === number && buy.team_id === entry.team.id),
  }))]));
  const top = chartTop(buys.map((buy) => buy.loadout_value));
  const selected = selectedRound !== undefined ? entriesByRound.get(selectedRound) : undefined;

  return (
    <>
      <ul className="economy-legend" aria-label="Team colours">
        {game.teams.map((team) => (
          <li key={team.id}><TeamName team={team} colours={colours} /></li>
        ))}
        <li className="economy-legend-note">Height on the chart: the value of everything the team took into the round.</li>
      </ul>
      <Chart economy={economy} teams={teams} entriesByRound={entriesByRound} rounds={rounds} top={top}
        selectedRound={selectedRound} onSelectRound={onSelectRound} />
      <details className="economy-rule">
        <summary>How each round is named</summary>
        <p>{economy.rule.summary}</p>
      </details>
      {selected && selectedRound !== undefined ? (
        <>
          <h4 className="economy-round-title">Round {selectedRound}</h4>
          <div className="economy-teams">
            {selected.map((entry) => (
              <TeamBlock key={entry.team.id} entry={entry} colours={colours} round={selectedRound} />
            ))}
          </div>
        </>
      ) : <p className="economy-hint">Choose a round on the chart to see what each team bought.</p>}
    </>
  );
}

export function EconomyView(props: EconomyViewProps) {
  const { game } = props;
  const load = useCallback((signal: AbortSignal) => getEconomy(game.id, signal), [game.id]);
  const { loading, error, data } = useApi(load);
  return (
    <section className="economy-view" aria-labelledby="economy-title">
      <h3 id="economy-title">Economy</h3>
      {data && <p className="economy-sub">What each team took into every round. Counted over: {data.counted_over}.</p>}
      {loading && <p role="status">Loading economy...</p>}
      {error && <p role="alert">Could not load the economy. {error.message}</p>}
      {data && <EconomyBody {...props} economy={data} />}
    </section>
  );
}
