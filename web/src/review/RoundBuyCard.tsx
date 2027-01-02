import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEventHandler } from "react";
import type { components } from "../api/schema";
import type { ApiResult } from "../api/useApi";
import { abilityInfo, abilityKeyOrder } from "../map/abilities";
import { agentDisplayName } from "../map/catalog";
import { agentPortraitUrl, gunPictureUrl } from "../map/mapImages";
import { playerName } from "../map/playerDisplay";
import { TeamLogo } from "../teams/TeamLogo";
import { hovers } from "./hovers";
import { roundBuys } from "./roundBuys";
import { TipBox } from "./ReviewTip";
import { formatValue, kindGlow, kindNames, sideName, type TeamBuy } from "./stats/economy";
import type { TeamColours } from "./useCoachTeam";
import { AbilityIcon } from "./utility/AbilityIcon";
import "./round-buy-card.css";

type Economy = components["schemas"]["Economy"];
type Team = components["schemas"]["Team"];

/** Where the card goes: by the chip it is for, clear of the whole list of rounds, whose top and bottom these are. */
export interface CardAnchor {
  round: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** The button that opened the list, which the card also stays clear of where it fits. */
  button?: { top: number; bottom: number };
  resized?: boolean;
  /** Why the round can't be picked for the heat, when it can't. */
  note?: string;
}

// The gap between the card and the list of rounds, and the room kept clear at the window's edges.
const GAP = 8;
const EDGE = 16;

type PlayerLoadout = components["schemas"]["PlayerLoadout"];
type Side = "left" | "right";
type TeamColumn = { team: Team; buy: TeamBuy | undefined };

/** The team's logo, the kind of round with its glow, and the team's value. The kind's words come from the service. */
function TeamHead({ column: { team, buy }, colours, side }: { column: TeamColumn; colours: TeamColours; side: Side }) {
  const name = team.name?.trim() || "Team unknown";
  const sideWords = buy ? sideName(buy.side) ?? "Side unknown" : undefined;
  return (
    <div className="round-buy-team" data-side={side} data-team={colours.get(team.id)}
      data-buy-tip={sideWords ? `${name}, ${sideWords}` : name}>
      <TeamLogo name={team.name} className="round-buy-logo" />
      <span className="sr-only">{name}{sideWords && `, ${sideWords}`}: </span>
      {!buy ? <span className="round-buy-missing">Not recorded</span> : <>
        <span className="round-buy-kind" data-buy={buy.kind ? kindGlow[buy.kind] : undefined} data-unknown={buy.kind ? undefined : true}
          data-buy-detail={buy.kind ? undefined : buy.missing.kind ?? "The kind of round could not be named."}>
          {buy.kind ? kindNames[buy.kind] : "Kind unknown"}
        </span>
        {buy.loadout_value === null
          ? <span className="round-buy-missing" data-buy-detail={buy.missing.loadout_value ?? "Value not recorded"}>Value not recorded</span>
          : <span className="round-buy-value" data-buy-detail="Team loadout value at barrier drop">{formatValue(buy.loadout_value)}</span>}
      </>}
    </div>
  );
}

function armorWords(armor: number | null) {
  return armor === null ? "armor not recorded" : armor >= 50 ? `heavy armor (${armor})` : armor > 0 ? `light armor (${armor})` : "no armor";
}

function ultimateWords({ ultimate_points: points, ultimate_points_needed: needed, ultimate_ready: ready }: PlayerLoadout) {
  if (ready) return "Ultimate ready at barrier drop";
  if (points === null) return "Ultimate points not recorded";
  return needed === null ? `Ultimate: ${points} ${points === 1 ? "point" : "points"}` : `Ultimate: ${points} of ${needed} points`;
}

/** A player's loadout in words, for the hover and screen readers. */
function loadoutWords(player: PlayerLoadout) {
  const who = `${playerName(player.name)}, ${agentDisplayName(player.agent) || "agent unknown"}`;
  const guns = player.guns?.length ? player.guns.join(" and ") : "gun not recorded";
  return `${who}. ${guns}, ${armorWords(player.armor)}. ${ultimateWords(player)}`;
}

const shield = "M10 2.6l6 2.3v4.6c0 3.7-2.5 6.6-6 7.9-3.5-1.3-6-4.2-6-7.9V4.9z";

/** Armor as one mark: filled heavy, half-filled light, outline none, a dash when not recorded. */
function ArmorMark({ armor, missing }: { armor: number | null; missing?: string }) {
  if (armor === null) return <span className="round-buy-armor" data-buy-detail={missing}>-</span>;
  const fill = armor >= 50 ? shield : armor > 0 ? "M10 2.6 4 4.9v4.6c0 3.7 2.5 6.6 6 7.9z" : undefined;
  return (
    <span className="round-buy-armor" data-none={fill ? undefined : true}>
      <svg viewBox="0 0 20 20" aria-hidden="true">{fill && <path data-fill d={fill} />}<path d={shield} /></svg>
    </span>
  );
}

/** The ultimate in a few characters: a boxed "Ult" when ready, the points as "5/7", or a dash when not recorded. */
function UltimateMark({ player }: { player: PlayerLoadout }) {
  const { ultimate_points: points, ultimate_points_needed: needed, ultimate_ready: ready, missing } = player;
  if (ready) return <span className="round-buy-ult" data-ready>Ult</span>;
  if (points === null) return <span className="round-buy-ult" data-buy-detail={missing.ultimate_points}>-</span>;
  return <span className="round-buy-ult">{needed === null ? points : `${points}/${needed}`}</span>;
}

/** Abilities held: each icon with a dot per charge held. An ability with none left is dimmed; unknown charges show "?". */
function Charges({ player }: { player: PlayerLoadout }) {
  if (!player.abilities) return <span className="round-buy-missing" data-buy-detail={player.missing.abilities ?? "Abilities not recorded"}>-</span>;
  const abilities = player.abilities.map(({ id, charges }) => ({ id, info: abilityInfo(player.agent, id), charges }))
    .filter(({ info }) => info.slot !== "Ultimate")
    .sort((a, b) => abilityKeyOrder(a.info) - abilityKeyOrder(b.info));
  return (
    <span className="round-buy-charges">
      {abilities.map(({ id, info, charges }) => (
        <span key={id} className="round-buy-charge" data-empty={charges === 0 || undefined}
          data-buy-detail={`${info.name}: ${charges === null ? "charges not recorded" : `${charges} held`}`}>
          <AbilityIcon info={info} letters />
          <span className="round-buy-dots" aria-hidden="true">
            {charges === null ? <b>?</b> : Array.from({ length: charges }, (_, dot) => <i key={dot} />)}
          </span>
        </span>
      ))}
    </span>
  );
}

function Face({ player }: { player: PlayerLoadout }) {
  const portrait = agentPortraitUrl(player.agent);
  const agent = agentDisplayName(player.agent);
  return portrait ? <img className="round-buy-face" src={portrait} alt="" />
    : <span className="round-buy-face" aria-hidden="true">{(agent || "?").slice(0, 2)}</span>;
}

/** One player's half of a row, mirrored on the right so both faces sit outside and the guns meet in the middle. */
function PlayerSide({ player, side, why }: { player: PlayerLoadout | undefined; side: Side; why?: string }) {
  if (!player) {
    return (
      <div className="round-buy-side" data-side={side} data-missing>
        <span className="round-buy-missing" data-buy-detail={why}>{why ? "Loadout not recorded" : ""}</span>
      </div>
    );
  }
  const gun = player.guns?.[0];
  const picture = gun && gunPictureUrl(gun);
  const cells = [
    <UltimateMark key="ult" player={player} />,
    <Charges key="charges" player={player} />,
    <ArmorMark key="armor" armor={player.armor} missing={player.missing.armor} />,
    <span key="gun" className="round-buy-gun" data-buy-detail={gun ? undefined : player.missing.guns}>
      {!gun ? "-" : picture ? <img src={picture} alt="" /> : gun}
    </span>,
  ];
  const words = loadoutWords(player);
  return (
    <button type="button" className="round-buy-side" data-side={side} data-buy-tip={words} aria-label={words} tabIndex={-1}>
      {side === "left" ? <><Face player={player} />{cells}</> : <>{cells.reverse()}<Face player={player} /></>}
    </button>
  );
}

/** Why a team's rows are empty, in the record's words. */
function noPlayers({ buy }: TeamColumn, round: number) {
  if (!buy) return `Nothing was recorded for this team in round ${round}.`;
  if (!buy.players) return buy.missing.players ?? "Player loadouts not recorded.";
  return buy.players.length ? undefined : "No player loadouts were recorded.";
}

/** Both teams face to face, one slim row per pair of players. */
function FaceToFace({ columns, round, colours }: { columns: TeamColumn[]; round: number; colours: TeamColours }) {
  const [left, right] = columns;
  // zero-ok: a team without players adds no rows, and the note below says why
  const rows = Math.max(left?.buy?.players?.length ?? 0, right?.buy?.players?.length ?? 0);
  const why = columns.map(column => noPlayers(column, round));
  return (
    <>
      <div className="round-buy-head">
        {left && <TeamHead column={left} colours={colours} side="left" />}
        <p className="round-buy-title">Round {round}<small>At barrier drop</small></p>
        {right && <TeamHead column={right} colours={colours} side="right" />}
      </div>
      {rows ? Array.from({ length: rows }, (_, row) => (
        <div key={row} className="round-buy-row">
          <PlayerSide player={left?.buy?.players?.[row]} side="left" why={why[0] ?? "Loadout not recorded"} />
          <i className="round-buy-mid" />
          <PlayerSide player={right?.buy?.players?.[row]} side="right" why={why[1] ?? "Loadout not recorded"} />
        </div>
      )) : <p className="round-buy-note">{why.filter(Boolean).join(" ") || "No player loadouts were recorded."}</p>}
    </>
  );
}

type LoadoutTip = { anchor: HTMLElement; detail?: string; touch: boolean };

/**
 * What both teams took into a round at barrier drop, shown over a round's chip while it is hovered or focused, or after
 * a tap on a touch screen (D-057). It reads the economy answer the review already holds, so hovering one round after
 * another asks the service for nothing. The rows can be inspected and scrolled without covering any chip.
 */
export function RoundBuyCard({ id, anchor, economy, teams, colours, onPointerEnter, onPointerLeave, onBlur, onNoRoom, returnToChip }: {
  id: string; anchor: CardAnchor; economy: ApiResult<Economy>; teams: Team[]; colours: TeamColours;
  onPointerEnter: PointerEventHandler; onPointerLeave: PointerEventHandler; onBlur: () => void; onNoRoom?: () => void;
  returnToChip: () => void;
}) {
  const card = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<CSSProperties>({ visibility: "hidden" });
  const [tip, setTip] = useState<LoadoutTip | null>(null);

  function explain(target: EventTarget, touch = false) {
    if (!(target instanceof Element)) return;
    const metadata = target.closest<HTMLElement>("[data-buy-detail]");
    const anchor = target.closest<HTMLElement>("[data-buy-tip]") ?? metadata;
    const detail = metadata?.dataset.buyDetail;
    setTip(current => current?.anchor === anchor && current.detail === detail && current.touch === touch
      ? current : anchor && card.current?.contains(anchor) ? { anchor, detail, touch } : null);
  }

  // Above the list of rounds, centred on the chip where it fits and kept inside the window, never over the list. Where
  // the card doesn't fit there, as on a phone with the player in the middle, it goes below if that has more room. It
  // stays clear of the list's button too, unless it only fits over it. A short window caps the card's height.
  useLayoutEffect(() => {
    const element = card.current;
    if (!element) return;
    const box = element.getBoundingClientRect();
    const centre = (anchor.left + anchor.right) / 2;
    const width = box.width;
    const left = Math.min(Math.max(centre - width / 2, EDGE), Math.max(EDGE, window.innerWidth - EDGE - width));
    const height = element.scrollHeight + box.height - element.clientHeight;
    const { button = anchor } = anchor;
    const both = { top: Math.min(anchor.top, button.top), bottom: Math.max(anchor.bottom, button.bottom) };
    const roomFor = (clear: typeof both) => [clear.top - GAP - EDGE, window.innerHeight - EDGE - (clear.bottom + GAP)];
    const clear = Math.max(...roomFor(both)) >= height ? both : anchor;
    const bottom = Math.max(EDGE, window.innerHeight - clear.top + GAP);
    const [above, below] = roomFor(clear);
    const under = above < height && below > above;
    const maxHeight = Math.max(0, under ? below : above);
    // If the viewport shrank, keep an already-open card only when at least one loadout can still be read.
    const firstRow = anchor.resized ? element.querySelector(".round-buy-row")?.getBoundingClientRect() : undefined;
    const minimum = firstRow ? firstRow.bottom - box.top + element.scrollTop : 36;
    if (maxHeight < minimum && onNoRoom && box.width) {
      if (element.contains(document.activeElement)) returnToChip();
      else onNoRoom();
      return;
    }
    setPlace({ left, maxHeight, ...(under ? { top: clear.bottom + GAP } : { bottom }) });
  }, [anchor, economy, onNoRoom, returnToChip]);

  const { data, error } = economy;
  return (
    <div ref={card} id={id} className="round-buy-card popup-surface" style={place} role="region"
      aria-label={`Round ${anchor.round} player loadouts`} tabIndex={-1}
      onPointerEnter={onPointerEnter}
      onPointerLeave={event => {
        onPointerLeave(event);
        if (hovers(event)) setTip(null);
      }}
      onPointerOver={event => { if (hovers(event)) explain(event.target); }}
      onFocus={event => explain(event.target)}
      onClick={event => explain(event.target, true)}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) onBlur();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" || event.key === "Tab") {
          event.preventDefault();
          returnToChip();
          return;
        }
        const player = (event.target as HTMLElement).closest<HTMLButtonElement>("button.round-buy-side");
        const players = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button.round-buy-side")];
        let next: HTMLButtonElement | null | undefined;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          const side = player ? players.filter(row => row.dataset.side === player.dataset.side) : players;
          const index = player ? side.indexOf(player) : -1;
          next = side[Math.max(0, index + (event.key === "ArrowDown" ? 1 : -1))];
        } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          const side = event.key === "ArrowLeft" ? "left" : "right";
          next = player
            ? player.parentElement?.querySelector<HTMLButtonElement>(`button[data-side="${side}"]`)
            : players.find(row => row.dataset.side === side);
        } else {
          return;
        }
        event.preventDefault();
        next?.focus();
      }}>
      {anchor.note && <p className="round-buy-blocked">{anchor.note}</p>}
      {data?.buys ? <FaceToFace columns={roundBuys(data, anchor.round, teams, colours)} round={anchor.round} colours={colours} /> : <>
        <p className="round-buy-title">Round {anchor.round}</p>
        <p className={error ? "form-error" : "round-buy-note"} role={error ? "alert" : undefined}>
          {error ? `The buys could not be loaded. ${error.message}` : !data ? "Loading the buys..."
            : data.missing.buys ?? "No buys were recorded for this game."}
        </p>
      </>}
      {tip && <TipBox anchor={tip.anchor} card={card} cardPlace={place}>
        {tip.anchor.dataset.buyTip}{tip.detail && <div>{tip.detail}</div>}
      </TipBox>}
    </div>
  );
}
