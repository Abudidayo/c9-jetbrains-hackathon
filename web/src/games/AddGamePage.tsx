import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { PageTitle } from "../PageTitle";
import { Link } from "react-router-dom";
import { LoadingPlaceholder } from "../LoadingPlaceholder";
import { ViewBoundary } from "../ViewBoundary";
import {
  addLibraryGame, ApiError, checkLibraryGame, getGame, getLibraryImport, getMyTeam, isUnreadableResponse,
  listEvaluationStatuses, listGames, listLibraryTeams,
} from "../api/client";
import type { components } from "../api/schema";
import { useApi } from "../api/useApi";
import { homeTeamIn } from "../teams/cloud9";
import { GameFinder } from "./GameFinder";
import { GameCard } from "./GameCard";
import { GameListError } from "./MoreOnScroll";
import { useRetryableApi } from "./useRetryableApi";
import "./add-game.css";

type Choice = components["schemas"]["LibraryChoice"];
type Game = components["schemas"]["Game"];
type ImportJob = components["schemas"]["ImportJob"];
type AddState =
  | { phase: "checking" | "copying" }
  | { phase: "existing"; copyProblem: string | null; missingRecords?: string | null; game?: Game }
  | { phase: "added"; gameId: string | null; game?: Game }
  | { phase: "failed"; message: string; canRetry?: boolean }
  | { phase: "retry-start"; message: string }
  | { phase: "retry-progress"; message: string; job: ImportJob | null; done: boolean };

type Step =
  | { kind: "pick"; error?: string }
  | { kind: "checking" }
  | { kind: "results"; path: string; choices: Choice[]; multiple: boolean };

const checkingMessage = "Looking for games in this folder...";
const noGames = "No games found here. Check the path and try again.";

function waitForPoll(signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = window.setTimeout(finish, 500);
    signal.addEventListener("abort", finish, { once: true });

    function finish() {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    }
  });
}

function Progress({ message }: { message: string }) {
  return (
    <div className="add-game-progress">
      <p>{message}</p>
      <div aria-hidden="true" className="add-game-progress-bar" />
    </div>
  );
}

function GameActions({ state, busy, onAdd }: { state?: AddState; busy: boolean; onAdd: () => void }) {
  const phase = state?.phase;
  const retry = state?.phase === "retry-start" || state?.phase === "retry-progress";
  return (
    <div className="add-game-card-actions">
      <div role="status">
        {state?.phase === "existing" && (
          <>
            <p className={state.copyProblem ? "form-notice form-error" : undefined}>
              {state.copyProblem ? `In your Library, but its copy can't be opened. ${state.copyProblem}` : "In your Library"}
            </p>
            {state.missingRecords && <p className="form-notice form-error">Problem with the saved copy: {state.missingRecords}</p>}
          </>
        )}
        {phase === "checking" && <Progress message="Checking the game..." />}
        {phase === "copying" && <Progress message="Copying it into your Library..." />}
        {phase === "added" && <p>Added to your Library</p>}
        {(state?.phase === "failed" || retry) && (
          <p className="form-notice form-error">{state.message}</p>
        )}
      </div>
      {phase === "existing" && <button className="button-main" disabled>Added</button>}
      {state?.phase === "added" && (
        <div className="add-game-links">
          {state.gameId && (
            <Link className="text-link add-game-text-link" to={`/library/games/${encodeURIComponent(state.gameId)}`}>Open game</Link>
          )}
          <Link className="text-link add-game-text-link" to="/library">Go to Library</Link>
        </div>
      )}
      {(phase === undefined || (state?.phase === "failed" && state.canRetry !== false) || retry) && (
        <button className="button-main" type="button" disabled={busy} onClick={onAdd}>
          {retry ? "Check progress again" : phase === "failed" ? "Try again" : "Add to Library"}
        </button>
      )}
    </div>
  );
}

// The service's answer when it no longer knows an add request.
const lostJob = "This add request could not be found.";

// The service may have acted on a request whose answer never arrived, came from a proxy that lost the
// service or timed out waiting for it, or arrived but could not be read.
function outcomeUnknown(error: unknown) {
  return error instanceof ApiError && (error.status === null || error.status === 502 || error.status === 504
    || (error.status >= 200 && error.status < 300));
}

// Whether the game was saved can't be told either while the service can't read the Library.
function savedCopyUnknown(error: unknown) {
  return outcomeUnknown(error) || (error instanceof ApiError && error.status === 503);
}

// A game added again keeps its saved review, so the review statuses are read again for Find games and
// after each add. The cards keep the last answer until the new one arrives.
function useReviewStatuses(version: number) {
  const load = useCallback((signal: AbortSignal) => {
    void version; // Give useApi a new request identity after an add.
    return listEvaluationStatuses(signal);
  }, [version]);
  const latest = useApi(load);
  const [shown, setShown] = useState(latest);
  if (!latest.loading && latest !== shown) setShown(latest);
  return latest.loading ? shown : latest;
}

function failedAdd(reason: string, canRetry = true): AddState {
  return { phase: "failed", message: `Could not add this game. ${reason} Your Library has not changed.`, canRetry };
}

function existingCopy(result: Pick<Choice, "library_copy_problem" | "library_records_missing">, game?: Game): AddState {
  return {
    phase: "existing",
    copyProblem: result.library_copy_problem ?? null,
    missingRecords: result.library_records_missing,
    game,
  };
}

async function savedGameDetail(gameId: string, signal: AbortSignal): Promise<AddState> {
  const saved = await getGame(gameId, signal);
  if (!saved.rounds?.length) {
    return {
      phase: "existing",
      game: saved.game,
      copyProblem: saved.missing?.rounds ?? "The game's round records could not be read.",
    };
  }
  if (saved.missing?.rounds) {
    return { phase: "existing", game: saved.game, copyProblem: null, missingRecords: saved.missing.rounds };
  }
  return { phase: "added", gameId, game: saved.game };
}

async function findSavedGame(gameId: string, signal: AbortSignal): Promise<AddState | null> {
  try {
    return await savedGameDetail(gameId, signal);
  } catch (error) {
    if (!(error instanceof ApiError) || (error.status !== 404 && error.status !== 503)) throw error;

    // The review also returns 404 when a saved game's details could not be read.
    const listing = await listGames(signal);
    const unreadable = listing.unreadable.find(({ id }) => id === gameId);
    if (unreadable) return { phase: "existing", copyProblem: unreadable.reason };
    const game = listing.games.find(({ id }) => id === gameId);
    if (!game) return null;
    // The Library may have recovered since the first detail request.
    try {
      return await savedGameDetail(gameId, signal);
    } catch (retryError) {
      if (!(retryError instanceof ApiError) || (retryError.status !== 404 && retryError.status !== 503)) {
        throw retryError;
      }
      return { phase: "existing", copyProblem: retryError.message, game };
    }
  }
}

// `done` is true when the service reported the add finished, so the game was saved.
async function recoverAdd(pick: { path: string; game_id: string }, signal: AbortSignal, done = false): Promise<AddState> {
  const missingJob = "The progress of this add was lost, usually because the local match service restarted. Your Library has not changed.";
  try {
    const saved = await findSavedGame(pick.game_id, signal);
    if (saved) return saved;

    const result = await checkLibraryGame(pick, signal);
    if (result.game_id === pick.game_id && result.already_in_library) {
      const game = result.game ?? undefined;
      return result.library_copy_problem || result.library_records_missing
        ? existingCopy(result, game)
        : { phase: "added", gameId: pick.game_id, game };
    }
    // A finished add is in the Library even when its copy can't be found or read now, such as when its folder
    // can't be opened.
    if (done) return { phase: "existing", copyProblem: "The Library can't find or read it now." };
    // A recheck that can't add the game says why, as a failed first check does.
    if (!result.readable) return failedAdd(result.message, result.can_retry);
    return { phase: "failed", message: missingJob };
  } catch (error) {
    const reason = error instanceof ApiError ? error.message : "Something went wrong.";
    const message = `Could not check progress. ${reason}`;
    if (done || savedCopyUnknown(error)) {
      return { phase: "retry-progress", job: null, done, message };
    }
    return { phase: "failed", message };
  }
}

const localTeams = (signal: AbortSignal) => listLibraryTeams("local", signal);

function AddGameContent() {
  const directory = useRetryableApi(localTeams);
  const [importing, setImporting] = useState(false);
  const teams = directory.data?.teams ?? [];
  const showImport = importing || (!directory.loading && !teams.length);
  const [path, setPath] = useState("");
  const [step, setStep] = useState<Step>({ kind: "pick" });
  const [adds, setAdds] = useState(() => new Map<string, AddState>());
  const request = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const previousStep = useRef(step.kind);
  const team = useRetryableApi(getMyTeam);
  const coachTeamId = team.data?.team_id;
  const [statusVersion, setStatusVersion] = useState(0);
  const evaluations = useReviewStatuses(statusVersion);
  // What stopped the games may have stopped the cards' team and statuses too, so they are asked for again with them.
  function retryCards() {
    if (team.error) team.retry();
    if (evaluations.error) setStatusVersion((version) => version + 1);
  }
  const cardError = [team.error, evaluations.error].find(isUnreadableResponse);
  const busy = [...adds.values()].some(({ phase }) => phase === "checking" || phase === "copying");
  const hasPendingJob = [...adds.values()].some(({ phase }) => phase === "retry-start" || phase === "retry-progress");

  useEffect(() => () => request.current?.abort(), []);

  useEffect(() => {
    if (step.kind === "results") heading.current?.focus();
    if (step.kind === "pick" && previousStep.current !== "pick") input.current?.focus();
    previousStep.current = step.kind;
  }, [step.kind]);

  async function findGames(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // A pasted path often carries spaces or a line break at either end.
    const picked = path.trim();
    if (request.current) return;
    if (!picked) {
      setStep({ kind: "pick", error: "Enter the full path to a game file or folder." });
      input.current?.focus();
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    setStep({ kind: "checking" });
    try {
      const result = await checkLibraryGame({ path: picked }, signal);
      if (signal.aborted) return;
      // Another tab may have added or reviewed a game since the statuses were read. Reading them after the check
      // means they include any game the check found in the Library.
      setStatusVersion((version) => version + 1);
      const listed = result.choices ?? [];
      const choices = result.game
        ? [{
            game: result.game,
            already_in_library: result.already_in_library,
            library_copy_problem: result.library_copy_problem,
            library_records_missing: result.library_records_missing,
          }]
        : listed;
      if (!choices.length) {
        setStep({ kind: "pick", error: result.message || noGames });
        return;
      }

      const initial = new Map<string, AddState>();
      if (result.game && !result.readable && !result.already_in_library) {
        initial.set(result.game.id, failedAdd(result.message, result.can_retry));
      }
      setAdds(initial);
      setStep({ kind: "results", path: picked, choices, multiple: listed.length > 0 });
    } catch (error) {
      if (!signal.aborted) setStep({ kind: "pick", error: error instanceof ApiError ? error.message : noGames });
    } finally {
      request.current = null;
    }
  }

  async function addGame(choice: Choice) {
    if (step.kind !== "results" || request.current || choice.already_in_library) return;

    const gameId = choice.game.id;
    const previous = adds.get(gameId);
    if (previous?.phase === "added" || previous?.phase === "existing") return;

    let job = previous?.phase === "retry-progress" ? previous.job : undefined;
    let startingJob = false;
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    const update = (state: AddState) => {
      if (signal.aborted) return;
      setAdds((current) => new Map(current).set(gameId, state));
      if (state.phase === "added" || state.phase === "existing") setStatusVersion((version) => version + 1);
    };
    const pick = { path: step.path, game_id: gameId };

    update({ phase: job?.status === "copying" ? "copying" : "checking" });
    try {
      if (previous?.phase === "retry-progress" && !job) {
        update(await recoverAdd(pick, signal, previous.done));
        return;
      }
      if (previous?.phase === "retry-start") {
        const saved = await findSavedGame(gameId, signal);
        signal.throwIfAborted();
        if (saved) {
          update(saved);
          return;
        }
      } else if (!job && step.multiple) {
        const result = await checkLibraryGame(pick, signal);
        signal.throwIfAborted();
        if (result.already_in_library) {
          update(existingCopy(result, result.game ?? undefined));
          return;
        }
        if (!result.readable) {
          // Another tab may have added this game before its original file or folder went missing.
          const saved = await findSavedGame(gameId, signal);
          signal.throwIfAborted();
          update(saved ?? failedAdd(result.message, result.can_retry));
          return;
        }
      }

      if (!job) {
        startingJob = true;
        job = await addLibraryGame(pick, signal);
      }
      while (!signal.aborted && (job.status === "checking" || job.status === "copying")) {
        update({ phase: job.status });
        await waitForPoll(signal);
        signal.throwIfAborted();
        job = await getLibraryImport(job.job_id, gameId, signal);
      }
      if (job.status === "failed") {
        update(failedAdd(job.message, job.can_retry));
      } else if (job.status === "done") {
        // Show the saved copy's details, which differ from what Find games read if the original changed since.
        update(await recoverAdd(pick, signal, true));
      }
    } catch (error) {
      if (signal.aborted) return;
      const reason = error instanceof ApiError ? error.message : "Something went wrong.";
      // Only the service's own answer that it can't find this add request says it is gone. Another 404, such as the
      // service's answer for an address it doesn't know or a plain one from something in between, doesn't.
      if (job && error instanceof ApiError && error.status === 404 && error.fromService && error.message === lostJob) {
        update(await recoverAdd(pick, signal));
      } else if (job) {
        update({ phase: "retry-progress", job, done: job.status === "done", message: `Could not check progress. ${reason}` });
      } else if (previous?.phase === "retry-start" && !startingJob) {
        update({ phase: savedCopyUnknown(error) ? "retry-start" : "failed", message: `Could not check progress. ${reason}` });
      } else if (startingJob && outcomeUnknown(error)) {
        update({ phase: "retry-start", message: `Could not tell whether adding this game started. ${reason}` });
      } else {
        update({ phase: "failed", message: `Could not start adding this game. ${reason}` });
      }
    } finally {
      request.current = null;
    }
  }

  return (
    <div className="library-page">
      <PageTitle>Add a game</PageTitle>
      {step.kind === "results" ? (
        <>
          <div className="add-game-results-header">
            <div role="status">
              <h1 ref={heading} tabIndex={-1} className="page-title">
                {step.choices.length} {step.choices.length === 1 ? "game found" : "games found"}
              </h1>
              <p className="mt-2 text-muted">{step.path}</p>
            </div>
            <button
              className="text-link add-game-text-link"
              type="button"
              disabled={busy}
              onClick={() => setStep({ kind: "pick" })}
            >
              Pick another file or folder
            </button>
          </div>
          {cardError && <p className="form-notice form-error" role="status">{cardError.message}</p>}
          <ul className="game-grid add-game-grid" aria-label="Games found" role="list">
            {step.choices.map((choice) => {
              const { game, already_in_library: existing } = choice;
              const state: AddState | undefined = existing
                ? existingCopy(choice)
                : adds.get(game.id);
              const copyProblem = state?.phase === "existing" && state.copyProblem;
              const canOpen = state?.phase === "added" || (state?.phase === "existing" && !copyProblem);
              const defaultStatus = copyProblem ? null : "Not started";
              const shown = state?.phase === "added" || state?.phase === "existing" ? state.game ?? game : game;
              return (
                <li key={game.id}>
                  <GameCard
                    game={shown}
                    coachTeam={homeTeamIn(shown.teams, coachTeamId)}
                    linked={canOpen}
                    status={evaluations.error ? null : (evaluations.data?.[game.id] ?? defaultStatus)}
                  />
                  <GameActions
                    state={state}
                    busy={busy || (hasPendingJob && state?.phase !== "retry-start" && state?.phase !== "retry-progress")}
                    onAdd={() => void addGame(choice)}
                  />
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <>
          <div className="finder-header">
            <h1 className="page-title">Add a game</h1>
            {step.kind === "pick" && (teams.length > 0 || directory.loading) &&
              <button className="my-team-button button-quiet" onClick={() => setImporting(!importing)}>
                {importing ? "Browse games" : "Import a file or folder"}
              </button>}
          </div>
          {step.kind === "pick" && directory.error && <GameListError message={directory.error.message} onRetry={() => { directory.retry(); retryCards(); }} />}
          {step.kind === "pick" && !showImport && (teams.length ?
            <GameFinder teams={teams} coachTeamId={coachTeamId ?? null} statuses={evaluations.data} onRetry={retryCards} />
            : <p role="status">Loading teams…</p>)}
          {step.kind === "pick" && showImport && (
            <>
              <form className="add-game-pick" onSubmit={findGames} noValidate>
                <label htmlFor="game-path">Game file or folder</label>
                <div className="add-game-path-row">
                  <input
                    ref={input}
                    id="game-path"
                    className="field"
                    type="text"
                    value={path}
                    placeholder="Full path to a file or folder"
                    required
                    spellCheck={false}
                    autoCapitalize="none"
                    autoComplete="off"
                    aria-describedby={step.error ? "game-path-error" : undefined}
                    aria-invalid={Boolean(step.error)}
                    onChange={(event) => {
                      setPath(event.target.value);
                      if (step.error) setStep({ kind: "pick" });
                    }}
                  />
                  <button className="button-main" type="submit">Find games</button>
                </div>
                {step.error && <p role="status" className="form-notice form-error" id="game-path-error">{step.error}</p>}
              </form>
            </>
          )}
          {step.kind === "checking" && (
            <>
              <div className="add-game-path-progress" aria-hidden="true">
                <Progress message={checkingMessage} />
              </div>
              <LoadingPlaceholder variant="cards" className="mt-5" label={checkingMessage} />
            </>
          )}
        </>
      )}
    </div>
  );
}

export function AddGamePage() {
  return <ViewBoundary><AddGameContent /></ViewBoundary>;
}
