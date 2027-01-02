import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { PageTitle } from "../PageTitle";
import { usePageTop } from "../usePageTop";
import { Link } from "react-router-dom";
import { LoadingPlaceholder } from "../LoadingPlaceholder";
import { ViewBoundary } from "../ViewBoundary";
import { cloud9GcIn, cloud9In } from "../teams/cloud9";
import { saveTeamChoice, useTeamChoice } from "../teams/teamChoice";
import { TEAM_PAGE_SIZE, getTeamOverview, listLibraryTeams, type TeamGameQuery } from "../api/client";
import type { components } from "../api/schema";
import { apiDate } from "../api/time";
import { Icon } from "./Icon";
import { agentDisplayName, agentPortraitUrl } from "../map";
import { TeamDisclosure, TeamEmpty, TeamGames, TeamBadge, TeamName, type LibraryTeam } from "./TeamGames";
import {
  countOf, gameCount, labelFor, labelText, numberedLabels, teamKey, teamLabels, type TeamLabel,
} from "./teamLabels";
import { rosterCoverage } from "./rosterCoverage";
import { clearTeamGameFilters, teamAddressName, teamInAddress, useGameListAddress } from "./gameListAddress";
import { GameListError } from "./MoreOnScroll";
import { useRetryableApi } from "./useRetryableApi";
import "./my-team.css";

type TeamOverview = components["schemas"]["TeamOverview"];
type Player = components["schemas"]["TeamPlayer"];
type Source = TeamGameQuery["source"];

// The result in each square of the last ten. A result that isn't known keeps a question mark.
const formMarks = {
  win: { label: "Won", mark: "W" },
  loss: { label: "Lost", mark: "L" },
  unknown: { label: "Result unavailable", mark: "?" },
};

const shortDate = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium", timeZone: "UTC",
});

type HeadingRef = RefObject<HTMLHeadingElement | null>;

function PendingRecord() {
  return (
    <>
      <div className="my-team-record">
        <LoadingPlaceholder variant="line" label="Loading record…" />
        <p className="my-team-caption">Record</p>
      </div>
      <div className="my-team-recent">
        <LoadingPlaceholder variant="line" label="Loading recent results…" />
        <p className="my-team-caption">Last 10 games, newest on the right</p>
      </div>
    </>
  );
}

function PendingTeam() {
  return (
    <div className="my-team-body">
      <section className="my-team-roster">
        <div className="my-team-section-bar"><h2>Players</h2></div>
        <LoadingPlaceholder variant="players" label="Loading players…" />
      </section>
      <section className="my-team-games">
        <div className="my-team-section-bar"><h2>Games</h2></div>
        <LoadingPlaceholder variant="cards" label="Loading team games…" />
      </section>
    </div>
  );
}

function TeamHeader({ team, label, labels, overview, loading, heading, children }: {
  team: LibraryTeam;
  label: TeamLabel;
  labels: Map<string, TeamLabel>;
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
      <div className="my-team-identity">
        <span className="my-team-crest"><TeamBadge team={team} /></span>
        <div>
          <h1 ref={heading} tabIndex={-1} className="page-title">
            {labelText(label)}
          </h1>
        </div>
      </div>
      {loading && <PendingRecord />}
      {overview && (
        <>
          {/* What each number is counted over sits right under it. */}
          <div className="my-team-record">
            {record?.wins != null && record.losses != null ? (
              <>
                {/* The gaps between the words are only drawn, so a screen reader gets the sentence instead. */}
                <p className="my-team-record-score">
                  <span className="sr-only">{`${record.wins} won, ${record.losses} lost`}</span>
                  <span className="my-team-wins" aria-hidden="true">{record.wins}</span><small aria-hidden="true">won</small>
                  <span className="my-team-losses" aria-hidden="true">{record.losses}</span><small aria-hidden="true">lost</small>
                </p>
                <p className="my-team-caption">{countOf(record.scored_games, "decided game")}</p>
              </>
            ) : (
              <>
                <p className="my-team-missing" title={record?.missing.wins}>Record unavailable</p>
                {record && <p className="my-team-caption">{countOf(record.scored_games, "decided game")}</p>}
              </>
            )}
          </div>
          <div className="my-team-recent">
            {recent?.games ? (
              <ul className="my-team-form" aria-label="Recent results" role="list">
                {recent.games.map(({ game_id, started_at, opponent, outcome }) => {
                  const { label, mark } = formMarks[outcome ?? "unknown"];
                  const date = shortDate.format(apiDate(started_at));
                  const name = labelText(labelFor(labels, opponent));
                  const map = maps.get(game_id)?.trim() || "Unknown map";
                  const description = `${label} against ${name} on ${map}, ${date}`;
                  return (
                    <li key={game_id}>
                      <Link
                        to={`/library/games/${encodeURIComponent(game_id)}`}
                        data-result={outcome ?? "unknown"}
                        aria-label={description}
                      >
                        <span className="my-team-result-mark" aria-hidden="true">{mark}</span>
                        <span className="my-team-result-tip popup-surface" aria-hidden="true">{description}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : null}
            <p className="my-team-caption" title="Newest on the right">
              {!recent?.games ? "Last 10 games" : recent.undated_games === 0
                ? `Last ${recent.shown_games} of ${gameCount(recent.total_games)}`
                : `Last ${gameCount(recent.shown_games)} with a date`}
            </p>
            {/* Games without a date can't be placed in the strip, so it says which games it was drawn from. */}
            {recent && recent.undated_games > 0 && (
              <p className="my-team-caption">
                {recent.games
                  ? `${countOf(recent.undated_games, "game")} without a date left out`
                  : recent.undated_games === 1 ? "The game has no date" : "No game has a date"}
              </p>
            )}
            {recent && !recent.games && recent.undated_games === 0 && recent.missing.games && (
              <p className="my-team-caption">{recent.missing.games}</p>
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

// A player's row shows this many agents on one line; Details shows the rest.
const agentsInRow = 3;

function PlayerRow({ player, name, open, onToggle }: {
  player: Player;
  name: string;
  open: boolean;
  onToggle: () => void;
}) {
  const detail = useId();
  const kd = player.kd;
  const kills = kd && `${countOf(kd.kills, "kill")}, ${countOf(kd.deaths, "death")}`;
  // zero-ok: with no agents recorded there are none beyond the row to count, so no "+N" is shown.
  const more = Math.max(0, (player.agents?.length ?? 0) - agentsInRow);
  return (
    <li className="my-team-player" data-open={open || undefined}>
      <div className="my-team-main-face"><AgentFace agent={player.main_agent} /></div>
      <div className="my-team-player-name">
        <h3 title={name}>{name}</h3>
        <p>{player.main_agent ? agentLabel(player.main_agent) : "Main agent unavailable"}</p>
      </div>
      <div className="my-team-kd">
        <b title={kd ? kd.missing.ratio : player.missing.kd}>{kd?.ratio?.toFixed(2) ?? "-"}</b>
        {!kd && <span>K/D unavailable</span>}
        {kd?.deaths ? <span title={kills!}>K/D over {gameCount(kd.games)}</span> : null}
        {kd && !kd.deaths && (
          <>
            <span>K/D</span>
            <span>{countOf(kd.kills, "kill")}, no deaths in {gameCount(kd.games)}</span>
          </>
        )}
      </div>
      <div className="my-team-agents">
        {player.agents ? (
          <ul aria-label="Games played by agent" role="list">
            {player.agents.map(({ agent, games }, index) => (
              <li key={agent} title={`${agentLabel(agent)}, ${gameCount(games)}`} hidden={!open && index >= agentsInRow}>
                <AgentFace agent={agent} showName />
                <span className="sr-only">{agentLabel(agent)}, </span>
                <span>{games}<span className="sr-only">{games === 1 ? " game" : " games"}</span></span>
              </li>
            ))}
          </ul>
        ) : <p>{player.missing.agents}</p>}
        <button type="button" className="my-team-player-more" aria-expanded={open} aria-controls={detail} onClick={onToggle}>
          {more > 0 && !open && <span>+{more}</span>}
          <span className="sr-only">Details for {name}</span>
          <Icon name="chevron" size={14} />
        </button>
      </div>
      <div id={detail} className="my-team-player-detail" hidden={!open}>
        <p>{player.games_with_agent} of {gameCount(player.observed_games)} with an agent recorded</p>
        <p>{kd ? `${kills} over ${gameCount(kd.games)}` : player.missing.kd}</p>
      </div>
    </li>
  );
}

type Roster = { overview: TeamOverview | null; error: Error | null };

/**
 * The team's players. One answer reads players for a few seconds at most, newest games first, so a team with many
 * games not read yet shows the players found so far and asks again until every game is checked.
 */
function useTeamRoster(teamId: string, source: Source, totalGames: number) {
  const [attempt, setAttempt] = useState(0);
  const [roster, setRoster] = useState<Roster>({ overview: null, error: null });
  useEffect(() => {
    if (!totalGames) return;
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      let checked = -1;
      let games = -1;
      try {
        for (;;) {
          // Each answer counts over the team's games as they are then, newest first, so its coverage is always over
          // one set of games. A game added or removed meanwhile starts the count again from the newest game.
          const overview = await getTeamOverview(teamId, source, signal, { limit: 0 });
          if (signal.aborted) return;
          setRoster({ overview, error: null });
          const total = overview.game_list.total_games;
          if (overview.games_checked >= total) return;
          // Over the same games, each answer checks at least one more. One that doesn't would ask again forever.
          if (total === games && overview.games_checked <= checked) {
            throw new Error("The rest of this team's games could not be checked for players.");
          }
          checked = overview.games_checked;
          games = total;
        }
      } catch (cause) {
        if (signal.aborted) return;
        const error = cause instanceof Error ? cause : new Error("Players could not be loaded.");
        setRoster((previous) => ({ overview: previous.overview, error }));
      }
    })();
    return () => controller.abort();
  }, [teamId, source, totalGames, attempt]);

  function retry() {
    setRoster((previous) => ({ overview: previous.overview, error: null }));
    setAttempt((count) => count + 1);
  }
  return { ...roster, retry };
}

/**
 * Where the Players column stops as the page scrolls: 16 pixels from the top of the window while it fits, or with its
 * end 16 pixels from the bottom when it is taller, so every player can be reached with the page's own scroll.
 */
function useStickyTop(section: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const element = section.current;
    if (!element) return;
    const fit = () => {
      const top = Math.min(16, window.innerHeight - element.offsetHeight - 16);
      element.style.setProperty("--roster-top", `${top}px`);
    };
    fit();
    window.addEventListener("resize", fit);
    const watcher = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
    watcher?.observe(element);
    return () => {
      window.removeEventListener("resize", fit);
      watcher?.disconnect();
    };
  }, [section]);
}

function TeamRoster({ totalGames, roster }: { totalGames: number; roster: ReturnType<typeof useTeamRoster> }) {
  const [open, setOpen] = useState<string>();
  const section = useRef<HTMLElement>(null);
  useStickyTop(section);
  const { overview, error, retry } = roster;
  const names = numberedLabels(
    overview?.players ?? [], (player) => player.id, (player) => ({ name: player.name?.trim() || "Unknown player" }),
  );
  // Every count comes from one answer, so coverage never counts over more games than that answer had.
  const total = overview?.game_list.total_games ?? totalGames;
  // zero-ok: before the first answer no game has been checked or read. rosterCoverage never writes these as counts
  // then: with none checked it says the games are being checked, or could not be checked.
  const checked = overview?.games_checked ?? 0;
  // zero-ok: as above, before the first answer no game has been found unreadable.
  const unreadable = overview?.games_unreadable ?? 0;
  const reading = !error && total > 0 && (!overview || checked < total);
  // Counted over the games read. Games that could not be read, or that a failed request never reached, are said apart.
  const coverage = rosterCoverage({
    // zero-ok: with no answer `checked` is 0, and a found count is never written for games not checked.
    total, checked, unreadable, found: overview?.games_with_players ?? 0, rest: reading ? "checking" : "stopped",
  });
  // A game's records can fail to be read for a moment, so the coach can ask for them again.
  const canRetry = Boolean(error) || (!reading && unreadable > 0);
  const players = overview?.players;
  return (
    <section ref={section} className="my-team-roster" aria-labelledby="my-team-players" aria-busy={reading}>
      <div className="my-team-section-bar"><h2 id="my-team-players">Players</h2></div>
      {players ? (
        <div className="my-team-roster-panel">
          <ul className="my-team-players" data-scrolls-sideways aria-label="Players" role="list">
            {players.map((player) => (
              <PlayerRow
                key={player.id} player={player} name={labelText(names.get(player.id)!)}
                open={open === player.id} onToggle={() => setOpen(open === player.id ? undefined : player.id)}
              />
            ))}
          </ul>
          <p className="my-team-roster-note">{coverage}</p>
        </div>
      ) : reading ? (
        <>
          <LoadingPlaceholder variant="players" label="Loading players…" />
          <p className="my-team-roster-note my-team-roster-progress">{coverage}</p>
        </>
      ) : (
        <p className="my-team-roster-empty">{coverage}</p>
      )}
      {canRetry && (
        <div className="my-team-roster-failed">
          {error && (
            <p className="form-notice form-error" role="alert">
              {players ? "The rest of the players could not be loaded." : "Players could not be loaded."} {error.message}
            </p>
          )}
          <button type="button" className="my-team-button button-quiet" onClick={retry}>Try again</button>
        </div>
      )}
    </section>
  );
}

function TeamBody({ overview, labels, source, canAddGames }: {
  overview: TeamOverview; labels: Map<string, TeamLabel>; source: Source; canAddGames: boolean;
}) {
  const total = overview.game_list.total_games;
  const roster = useTeamRoster(overview.team.id, source, total);
  // On a narrow screen the players sit above the cards, so their height is needed to put the cards back in view.
  const players = roster.overview;
  const readyToRestore = !total || Boolean(roster.error || (players && players.games_checked >= players.game_list.total_games));
  return (
    <div className="my-team-body">
      <TeamRoster totalGames={total} roster={roster} />
      <TeamGames overview={overview} labels={labels} source={source} canAddGames={canAddGames} readyToRestore={readyToRestore} />
    </div>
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
  // The record and the first cards come at once. Players take longer to read, so they follow on their own.
  const loadOverview = useCallback(
    (signal: AbortSignal) => getTeamOverview(current.id, source, signal, {
      limit: TEAM_PAGE_SIZE, include_players: false,
    }), [current.id, source],
  );
  const { data, loading, error, retry } = useRetryableApi(loadOverview);
  const labels = teamLabels(teams, data?.opponents);
  return (
    // Teal and red mean the coach's team and its opponent, so another team's page shows its results in bone and grey.
    <div className="my-team-view" data-side={current.id === coachTeamId ? "coach" : "opponent"}>
      <TeamHeader
        team={data?.team ?? current} label={label} labels={labels}
        overview={data} loading={loading} heading={heading}
      >
        {controls}
      </TeamHeader>
      {loading && <PendingTeam />}
      {error && <GameListError message={error.message} onRetry={retry} />}
      {data && <TeamBody key={current.id} overview={data} labels={labels} source={source} canAddGames={canAddGames} />}
    </div>
  );
}

interface MyTeamPageProps {
  sampleDataLoaded: boolean;
  canAddGames?: boolean;
}

function MyTeamContent({ sampleDataLoaded, canAddGames = false }: MyTeamPageProps) {
  usePageTop();
  const source = sampleDataLoaded ? "invented" : "local";
  const loadTeams = useCallback((signal: AbortSignal) => listLibraryTeams(source, signal), [source]);
  const directory = useRetryableApi(loadTeams);
  const savedTeam = useTeamChoice();
  const { address, update } = useGameListAddress();
  const focusChoice = useRef<string>(undefined);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const teams = directory.data?.teams ?? [];
  // Cloud9 is home in this build and the saved team only when Cloud9 isn't in the Library (D-041). The saved team is
  // kept even when it has left the Library, so the page can say so.
  const mainRoster = cloud9In(teams);
  const gcRoster = cloud9GcIn(teams);
  const home = mainRoster ?? gcRoster;
  const labels = teamLabels(teams);
  const gcName = gcRoster && teamAddressName(labels, teamKey(gcRoster));
  const showGc = Boolean(mainRoster && gcName === address.get("roster"));
  const selectedRoster = showGc && gcRoster ? gcRoster : home;
  const coachTeamId = selectedRoster?.id ?? savedTeam.data?.team_id;

  // Saving a choice removes the button that made it, so the keyboard carries on from the team's name.
  useEffect(() => {
    if (focusChoice.current && coachTeamId === focusChoice.current) {
      focusChoice.current = undefined;
      heading.current?.focus();
    }
  }, [coachTeamId]);

  function show(team?: LibraryTeam, nextGc = showGc) {
    const nextRoster = nextGc ? gcRoster : home;
    const nextId = team?.id ?? nextRoster?.id ?? savedTeam.data?.team_id;
    update({
      ...(nextId === current?.id ? {} : clearTeamGameFilters),
      team: team && teamAddressName(labels, teamKey(team)),
      roster: nextGc ? gcName : undefined,
    });
    setSaveError(false);
  }

  async function choose(team: LibraryTeam) {
    setSaveError(false);
    setSaving(true);
    try {
      await saveTeamChoice(team.id);
      focusChoice.current = team.id;
      update({ team: undefined });
      savedTeam.retry();
    } catch {
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  }

  const coachTeam = teams.find((team) => team.id === coachTeamId);
  const others = teams.filter(team =>
    team.id !== coachTeamId && team.id !== mainRoster?.id && team.id !== gcRoster?.id);
  const preview = teamInAddress(address.get("team"), others, labels);
  const current = preview ?? coachTeam ?? (coachTeamId ? {
    id: coachTeamId, name: null, missing: { name: "The team is no longer listed in this Library." },
  } : undefined);
  // Only a saved team that has left the Library isn't on the list.
  const labelOf = (team: LibraryTeam) => labels.get(teamKey(team)) ?? { name: "My team" };
  const isLoading = directory.loading || (!home && savedTeam.loading);
  const loadError = directory.error ?? (home ? null : savedTeam.error);

  return (
    <div className="my-team">
      <PageTitle>My team</PageTitle>
      {saveError && <p role="alert" className="my-team-error form-notice form-error">Your team choice could not be saved. Try again.</p>}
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
          {loadError ? <GameListError message={loadError.message} onRetry={() => {
            if (directory.error) directory.retry();
            if (savedTeam.error) savedTeam.retry();
          }} />
            : teams.length > 0 ? (
              <section className="my-team-picker" aria-labelledby="choose-team">
                <h2 id="choose-team">Choose your team</h2>
                <ul role="list">
                  {teams.map((team) => (
                    <li key={team.id}>
                      <button type="button" className="my-team-button button-quiet" disabled={saving} onClick={() => void choose(team)}>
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
              <div className="my-team-switch" role="group" aria-label="Choose a team">
              <div className="my-team-mine">
                {mainRoster && gcRoster ? [mainRoster, gcRoster].map(roster => (
                  <button
                    key={roster.id} type="button" className="my-team-button button-quiet"
                    aria-pressed={current.id === roster.id}
                    onClick={() => show(undefined, roster.id === gcRoster.id)}
                  >
                    <TeamBadge team={roster} />
                    {/* The board names both rosters in full: Cloud9 and Cloud9 GC. */}
                    <span className="my-team-button-words"><TeamName label={labelOf(roster)} /></span>
                  </button>
                )) : (
                  <button
                    type="button" className="my-team-button button-quiet"
                    aria-pressed={current.id === coachTeamId} onClick={() => show()}
                  >
                    {coachTeam && <TeamBadge team={coachTeam} />}
                    <span className="my-team-button-words">
                      {coachTeam ? <TeamName label={labelOf(coachTeam)} /> : "My team"}
                    </span>
                  </button>
                )}
              </div>
              {others.length > 0 && (
                <TeamDisclosure
                  label={preview ? labelText(labelOf(preview)) : "Other teams"}
                  name={preview && `Other teams, ${labelText(labelOf(preview))} shown`}
                  className="my-team-other"
                  active={Boolean(preview)}
                  disabled={saving}
                  icon={preview ? <TeamBadge team={preview} /> : <Icon name="grid" />}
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
              </div>
              {preview && !home && (
                <button type="button" className="my-team-button button-quiet" disabled={saving} onClick={() => void choose(preview)}>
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

export function MyTeamPage(props: MyTeamPageProps) {
  return <ViewBoundary><MyTeamContent {...props} /></ViewBoundary>;
}
