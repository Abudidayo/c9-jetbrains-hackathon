export type EvaluationStatus = "Not started" | "In progress" | "Done";

interface CoachGames {
  coachTeamId: string | null;
  statusForGame: (gameId: string) => EvaluationStatus;
}

const defaults: CoachGames = {
  coachTeamId: null,
  statusForGame: () => "Not started",
};

// C9-61 will supply the chosen team and the saved evaluation status for each game here.
export function useCoachGames(): CoachGames {
  return defaults;
}
