import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { components } from "../api/schema";
import type { ApiResult } from "../api/useApi";
import { Loadouts } from "./stats/EconomyView";
import { roundBuys } from "./roundBuys";
import { formatValue, kindGlow, kindNames, sideName, type TeamBuy } from "./stats/economy";
import { TeamName } from "./TeamName";
import type { TeamColours } from "./useCoachTeam";
import "./stats/economy.css";

type Economy = components["schemas"]["Economy"];
type Team = components["schemas"]["Team"];

/** Where the card goes: over the chip it is for, by the chip's box on the page. */
export interface CardAnchor {
  round: number;
  left: number;
  right: number;
  top: number;
  /** Why the round can't be picked for the heat, when it can't. */
  note?: string;
}

// The gap between the card and its chip, and the room kept clear at the window's edges.
const GAP = 8;
const EDGE = 16;

function TeamBuyHead({ team, buy, colours }: { team: Team; buy: TeamBuy | undefined; colours: TeamColours }) {
  const side = buy && sideName(buy.side);
  return (
    <div className="round-buy-head">
      <b className="round-buy-team"><TeamName team={team} colours={colours} /></b>
      {buy && <span className="economy-team-side">{side ?? "Side unknown"}</span>}
      {buy && (
        <span className="round-buy-facts">
          {/* The same words as the Economy view, from the service's kind. The web app never names a kind itself. */}
          <span className="round-buy-kind" data-buy={buy.kind ? kindGlow[buy.kind] : undefined}>
            {buy.kind ? kindNames[buy.kind] : "Kind unknown"}
          </span>
          <b>{buy.loadout_value === null ? "Value not recorded" : formatValue(buy.loadout_value)}</b>
        </span>
      )}
    </div>
  );
}

function TeamBuyBlock({ team, buy, round, colours }: { team: Team; buy: TeamBuy | undefined; round: number; colours: TeamColours }) {
  return (
    <section className="round-buy-team-block" data-team={colours.get(team.id)}>
      <TeamBuyHead team={team} buy={buy} colours={colours} />
      {!buy ? <p className="round-buy-note">Nothing was recorded for this team in round {round}.</p> : <>
        {buy.kind === null && <p className="round-buy-note">{buy.missing.kind ?? "The kind of round could not be named."}</p>}
        {buy.players?.length ? <Loadouts team={team} round={round} players={buy.players} summary />
          : <p className="round-buy-note">{buy.players ? "No player loadouts were recorded." : buy.missing.players ?? "Player loadouts not recorded."}</p>}
      </>}
    </section>
  );
}

/**
 * What both teams took into a round at barrier drop, shown over a round's chip while it is hovered or focused, or after
 * a tap on a touch screen (D-052). It reads the economy answer the review already holds, so hovering one round after
 * another asks the service for nothing. It says nothing about who won the round (D-032), and the pointer passes
 * through it, so the next chip can still be hovered.
 */
export function RoundBuyCard({ anchor, economy, teams, colours }: {
  anchor: CardAnchor; economy: ApiResult<Economy>; teams: Team[]; colours: TeamColours;
}) {
  const card = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<CSSProperties>({ visibility: "hidden" });

  // Over the chip, centred on it where it fits and kept inside the window, never over the chip itself. A short window
  // caps the card's height, so it still ends above the chip.
  useLayoutEffect(() => {
    const box = card.current?.getBoundingClientRect();
    if (!box) return;
    const centre = (anchor.left + anchor.right) / 2;
    const width = box.width;
    const left = Math.min(Math.max(centre - width / 2, EDGE), Math.max(EDGE, window.innerWidth - EDGE - width));
    setPlace({ left, bottom: window.innerHeight - anchor.top + GAP, maxHeight: Math.max(120, anchor.top - GAP - EDGE) });
  }, [anchor, economy]);

  const { data, error } = economy;
  const coach = teams.find((team) => colours.get(team.id) === "coach");
  return (
    <div ref={card} className="round-buy-card" aria-hidden="true" style={place}>
      <p className="round-buy-title">
        <b>Round {anchor.round}</b>
        <span>What each team took in at barrier drop</span>
      </p>
      {anchor.note && <p className="round-buy-blocked">{anchor.note}</p>}
      {error ? <p className="round-buy-note">The buys could not be loaded. {error.message}</p>
        : !data ? <p className="round-buy-note">Loading the buys...</p>
          : data.buys === null ? <p className="round-buy-note">{data.missing.buys ?? "No buys were recorded for this game."}</p>
            : (
              <div className="round-buy-teams">
                {roundBuys(data, anchor.round, teams, colours).map(({ team, buy }) => (
                  <TeamBuyBlock key={team.id} team={team} buy={buy} round={anchor.round} colours={colours} />
                ))}
              </div>
            )}
      {coach && data?.buys && (
        <p className="round-buy-key">The round's glow is {coach.name?.trim() || "your team"}'s buy.</p>
      )}
    </div>
  );
}
