import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Link } from "react-router-dom";
import { LoadingPlaceholder } from "../LoadingPlaceholder";
import { cloud9In } from "../teams/cloud9";
import { getMyTeam, getTeamOverview, isNothingSaved, listLibraryTeams, saveMyTeam, type TeamGameQuery } from "../api/client";
import type { components } from "../api/schema";
import { apiDate } from "../api/time";
import { useApi } from "../api/useApi";
import { agentDisplayName, agentPortraitUrl } from "../map";
import { TeamDisclosure, TeamEmpty, TeamGames, TeamBadge, TeamName, type LibraryTeam } from "./TeamGames";
import {
  countOf, gameCount, labelFor, labelText, numberedLabels, teamKey, teamLabels, type TeamLabel,
} from "./teamLabels";
import "./my-team.css";

type TeamOverview = components["schemas"]["TeamOverview"];
type Player = components["schemas"]["TeamPlayer"];
type Source = TeamGameQuery["source"];

const formMarks = {
  win: { label: "Won", mark: "✓" },
  loss: { label: "Lost", mark: "×" },
  unknown: { label: "Result unavailable", mark: "?" },
};

const shortDate = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium", timeZone: "UTC",
});

async function readTeamChoice(signal: AbortSignal) {
  try {
    return await getMyTeam(signal);
  } catch (error) {
    if (isNothingSaved(error)) return null;
    throw error;
  }
}

type HeadingRef = RefObject<HTMLHeadingElement | null>;

function PendingRecord() {
  return (
    <>
      <div className="my-team-record">
        <p className="my-team-label">Record</p>
        <LoadingPlaceholder variant="line" label="Loading record…" />
      </div>
      <div className="my-team-recent">
        <p className="my-team-label">Last 10 games, newest on the right</p>
        <LoadingPlaceholder variant="line" label="Loading recent results…" />
      </div>
    </>
  );
}

function PendingTeam() {
  return (
    <>
      <section className="my-team-games">
        <h2>Games</h2>
        <LoadingPlaceholder variant="cards" label="Loading team games…" />
      </section>
      <section className="my-team-roster">
        <h2 className="my-team-label">Players</h2>
        <LoadingPlaceholder variant="players" label="Loading players…" />
      </section>
    </>
  );
}

function TeamHeader({ team, label, labels, coach, overview, loading, heading, children }: {
  team: LibraryTeam;
  label: TeamLabel;
  labels: Map<string, TeamLabel>;
  coach: boolean;
  overview: TeamOverview | null;
  loading: boolean;
  heading: HeadingRef;
  children: ReactNode;
}) {
  const record = overview?.record;
  const recent = overview?.recent;
  const maps = new Map(overview?.game_list.games.map(({ game }) => [game.id, game.map]));

  return (
    <div className="my-team-header">
      <div className="my-team-identity" data-side={coach ? "coach" : "opponent"}>
        <TeamBadge team={team} />
        <div>
          <h1 ref={heading} tabIndex={-1} className="page-title">
            {labelText(label)}
          </h1>
          <p className="text-muted">
            {overview ? `${gameCount(overview.game_list.total_games)} in your Library` : "Games in your Library"}
          </p>
        </div>
      </div>
      {loading && <PendingRecord />}
      {overview && (
        <>
          <div className="my-team-record">
            <p className="my-team-label">Record</p>
            {record?.wins != null && record.losses != null ? (
              <div className="my-team-record-score">
                <span className="my-team-wins">{record.wins}<small aria-label="wins">W</small></span>
                <span aria-hidden="true"> - </span>
                <span className="my-team-losses">{record.losses}<small aria-label="losses">L</small></span>
              </div>
            ) : <p className="text-muted" title={record?.missing.wins}>Record unavailable</p>}
            {record && (
              <p className="text-muted">
                {gameCount(record.scored_games)} with a final score
              </p>
            )}
          </div>
          <div className="my-team-recent">
            <p className="my-team-label">Last 10 games, newest on the right</p>
            {recent?.games ? (
              <>
                <ul className="my-team-form" aria-label="Recent results" role="list">
                  {recent.games.map(({ game_id, started_at, opponent, outcome }) => {
                    const { label, mark } = formMarks[outcome ?? "unknown"];
                    const date = shortDate.format(apiDate(started_at));
                    const name = labelText(labelFor(labels, opponent));
                    const map = maps.get(game_id)?.trim() || "Unknown map";
                    const description = `${label} · ${name} · ${map} · ${date}`;
                    return (
                      <li key={game_id}>
                        <Link
                          to={`/library/games/${encodeURIComponent(game_id)}`}
                          data-result={outcome ?? "unknown"}
                          aria-label={description}
                        >
                          <span aria-hidden="true">{mark}</span>
                          <span className="my-team-result-tip" aria-hidden="true">{description}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
                <p className="text-muted">
                  {recent.undated_games > 0
                    ? `${recent.shown_games} of ${gameCount(recent.total_games)}, ${
                      recent.shown_games === recent.dated_games ? "every game" : `the latest of the ${recent.dated_games}`
                    } with a date; ${recent.undated_games} without a date ${recent.undated_games === 1 ? "is" : "are"} left out`
                    : `${recent.shown_games} of ${gameCount(recent.total_games)}`}
                </p>
              </>
            ) : (
              <p className="text-muted">
                {recent && recent.undated_games > 0
                  ? recent.undated_games === 1
                    ? "1 game, without a date, so it is left out"
                    : `${recent.undated_games} games, none with a date, so all ${recent.undated_games} are left out`
                  : recent?.missing.games}
              </p>
            )}
          </div>
        </>
      )}
      {children}
    </div>
  );
}

// As on the map, an agent the feed gives by an ID that isn't known is never shown by that ID.
function agentLabel(agent: string) {
  return agentDisplayName(agent) ?? "Unknown agent";
}

function AgentFace({ agent, showName = false }: { agent: string | null; showName?: boolean }) {
  const [failed, setFailed] = useState(false);
  const source = agentPortraitUrl(agent);
  if (source && !failed) {
    return <img src={source} alt="" loading="lazy" onError={() => setFailed(true)} />;
  }
  if (showName && agent) {
    return <span className="my-team-agent-name" aria-hidden="true">{agentLabel(agent)}</span>;
  }
  return <span className="my-team-initials" aria-hidden="true">{agentDisplayName(agent)?.slice(0, 2) ?? "?"}</span>;
}

function PlayerCard({ player, name }: { player: Player; name: string }) {
  const kd = player.kd;
  return (
    <li className="my-team-player">
      <div className="my-team-main-face"><AgentFace agent={player.main_agent} /></div>
      <div>
        <h3>{name}</h3>
        <p className="text-muted">{player.main_agent ? agentLabel(player.main_agent) : "Main agent unavailable"}</p>
      </div>
      <div className="my-team-kd">
        <b title={kd ? kd.missing.ratio : player.missing.kd}>{kd?.ratio?.toFixed(2) ?? "—"}</b>
        <span title="Kills per death">{kd ? "K/D" : "K/D unavailable"}</span>
      </div>
      {kd && (
        <p className="my-team-player-scope" title={kd.deaths ? `${countOf(kd.kills, "kill")}, ${countOf(kd.deaths, "death")}` : undefined}>
          {kd.deaths
            ? `K/D over ${gameCount(kd.games)}`
            : `${countOf(kd.kills, "kill")}, no deaths in ${gameCount(kd.games)}`}
        </p>
      )}
      <div className="my-team-agents">
        {player.agents ? (
          <ul aria-label="Games played by agent" role="list">
            {player.agents.map(({ agent, games }) => (
              <li key={agent} title={`${agentLabel(agent)} · ${gameCount(games)}`}>
                <AgentFace agent={agent} showName />
                <span className="sr-only">{agentLabel(agent)}, </span>
                <span>{games}<span className="sr-only">{games === 1 ? " game" : " games"}</span></span>
              </li>
            ))}
          </ul>
        ) : <p>{player.missing.agents}</p>}
        <p>{player.games_with_agent} of {gameCount(player.observed_games)} with an agent recorded</p>
      </div>
    </li>
  );
}

function TeamView({ current, label, teams, source, coachTeamId, canAddGames, heading, controls }: {
  current: LibraryTeam;
  label: TeamLabel;
  teams: LibraryTeam[];
  source: Source;
  coachTeamId: string;
  canAddGames: boolean;
  heading: HeadingRef;
  controls: ReactNode;
}) {
  const loadOverview = useCallback(
    (signal: AbortSignal) => getTeamOverview(current.id, source, signal), [current.id, source],
  );
  const { data, loading, error } = useApi(loadOverview);
  const labels = teamLabels(teams, data?.opponents);
  const players = numberedLabels(
    data?.players ?? [], (player) => player.id, (player) => ({ name: player.name?.trim() || "Unknown player" }),
  );
  return (
    <>
      <TeamHeader
        team={data?.team ?? current} label={label} labels={labels} coach={current.id === coachTeamId}
        overview={data} loading={loading} heading={heading}
      >
        {controls}
      </TeamHeader>
      {loading && <PendingTeam />}
      {error && <p className="text-muted" role="alert">{error.message}</p>}
      {data && (
        <>
          <TeamGames
            key={current.id} overview={data} labels={labels} source={source}
            coachTeamId={coachTeamId} canAddGames={canAddGames}
          />
          <section className="my-team-roster" aria-labelledby="my-team-players">
            <h2 id="my-team-players" className="my-team-label">Players</h2>
            {data.players ? (
              <>
                <p className="text-muted">
                  Main agent and games played by agent. Players recorded in {data.games_with_players} of {gameCount(data.game_list.total_games)}.
                </p>
                <ul className="my-team-grid" aria-label="Players" role="list">
                  {data.players.map((player) => (
                    <PlayerCard key={player.id} player={player} name={labelText(players.get(player.id)!)} />
                  ))}
                </ul>
              </>
            ) : (
              <p className="text-muted">
                {data.missing.players}{" "}
                Players recorded in {data.games_with_players} of {gameCount(data.game_list.total_games)}.
              </p>
            )}
          </section>
        </>
      )}
    </>
  );
}

export function MyTeamPage({ sampleDataLoaded, canAddGames = false }: {
  sampleDataLoaded: boolean;
  canAddGames?: boolean;
}) {
  const source = sampleDataLoaded ? "invented" : "local";
  const loadTeams = useCallback((signal: AbortSignal) => listLibraryTeams(source, signal), [source]);
  const directory = useApi(loadTeams);
  const savedTeam = useApi(readTeamChoice);
  const [choice, setChoice] = useState<string>();
  const [preview, setPreview] = useState<LibraryTeam>();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const teams = directory.data?.teams ?? [];
  const home = cloud9In(teams);
  const coachTeamId = home?.id ?? choice ?? savedTeam.data?.team_id;

  // Saving a choice removes the button that made it, so the keyboard carries on from the team's name.
  useEffect(() => {
    if (choice) heading.current?.focus();
  }, [choice]);

  function show(team?: LibraryTeam) {
    setPreview(team);
    setSaveError(false);
  }

  async function choose(team: LibraryTeam) {
    setSaveError(false);
    setSaving(true);
    try {
      await saveMyTeam({ team_id: team.id });
      setChoice(team.id);
      setPreview(undefined);
    } catch {
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  }

  const coachTeam = teams.find((team) => team.id === coachTeamId);
  const current = preview ?? coachTeam ?? (coachTeamId && {
    id: coachTeamId, name: null, missing: { name: "The team is no longer listed in this Library." },
  });
  const others = teams.filter((team) => team.id !== coachTeamId);
  const labels = teamLabels(teams);
  // Only a saved team that has left the Library isn't on the list.
  const labelOf = (team: LibraryTeam) => labels.get(teamKey(team)) ?? { name: "My team" };
  const isLoading = directory.loading || (!home && savedTeam.loading);
  const loadError = directory.error ?? (home ? null : savedTeam.error);

  return (
    <div className="my-team">
      <title>My team | Team Scouter</title>
      {saveError && <p role="alert" className="my-team-error">Your team choice could not be saved. Try again.</p>}
      {isLoading ? (
        <>
          <div className="my-team-header">
            <div className="my-team-identity">
              <LoadingPlaceholder variant="line" label="Loading your team…" />
              <div className="my-team-pending-name" aria-hidden="true" />
            </div>
            <PendingRecord />
          </div>
          <PendingTeam />
        </>
      ) : loadError || !current || !coachTeamId ? (
        <>
          <h1 className="page-title">My team</h1>
          {loadError ? <p role="alert" className="mt-2 text-muted">{loadError.message}</p>
            : teams.length > 0 ? (
              <section className="my-team-picker" aria-labelledby="choose-team">
                <h2 id="choose-team">Choose your team</h2>
                <p className="text-muted">Pick your team from the teams in your Library.</p>
                <ul role="list">
                  {teams.map((team) => (
                    <li key={team.id}>
                      <button type="button" className="my-team-button" disabled={saving} onClick={() => void choose(team)}>
                        <TeamBadge team={team} />
                        <TeamName label={labelOf(team)} />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : <TeamEmpty canAddGames={canAddGames}>No teams in your Library yet.</TeamEmpty>}
        </>
      ) : (
        <TeamView
          current={current}
          label={labelOf(current)}
          teams={teams}
          coachTeamId={coachTeamId}
          source={source}
          canAddGames={canAddGames}
          heading={heading}
          controls={
            <div className="my-team-switcher">
              <button
                type="button" className="my-team-button"
                aria-pressed={current.id === coachTeamId} onClick={() => show()}
              >
                {coachTeam && <TeamBadge team={coachTeam} />}
                {coachTeam ? <TeamName label={labelOf(coachTeam)} /> : "My team"}
              </button>
              {others.length > 0 && (
                <TeamDisclosure
                  label={preview ? `Other teams · ${labelText(labelOf(preview))}` : "Other teams"}
                  className="my-team-other"
                  active={Boolean(preview)}
                  disabled={saving}
                >
                  {(close) => (
                    <>
                      <p className="my-team-label">Other teams</p>
                      <ul role="list">
                        {others.map((team) => (
                          <li key={team.id}>
                            <button type="button" aria-pressed={preview?.id === team.id} onClick={() => {
                              close();
                              show(team);
                            }}>
                              <TeamBadge team={team} />
                              <TeamName label={labelOf(team)} />
                            </button>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </TeamDisclosure>
              )}
              {preview && !home && (
                <button type="button" className="my-team-button" disabled={saving} onClick={() => void choose(preview)}>
                  {saving ? "Saving…" : "Make this my team"}
                </button>
              )}
            </div>
          }
        />
      )}
    </div>
  );
}
