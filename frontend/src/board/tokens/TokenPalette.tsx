import { useEffect, useId, useMemo, useRef } from "react";
import { getAbility, getAgentByName, listAgents } from "@/maps";
import { useAppStore } from "@/store";
import { AbilityFace, AgentFace } from "./AgentFace";
import { APPROXIMATE_SIZE_NOTE, getAbilityShape, type AbilityShapeKind } from "./abilityShapes";
import {
  groupAgentsByRole,
  PLACEABLE_SLOTS,
  sameItem,
  SLOT_LABELS,
  type PlaceableItem,
} from "./paletteModel";
import { TOKEN_TOOL_ID, usePaletteStore } from "./paletteStore";
import { placeToken, viewCentreInGame } from "./placement";
import { SIDE_STYLES } from "./sideStyle";
import { hasDragItem, dropOnBoard, writeDragItem } from "./tokenDrag";
import styles from "./TokenPalette.module.css";

const SHAPE_WORDS: Record<AbilityShapeKind, string> = {
  circle: "area",
  line: "wall",
  cone: "cone",
  none: "",
};

function SideIcon({ side }: { side: "attack" | "defense" }) {
  const style = SIDE_STYLES[side];
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
      <circle
        cx="10"
        cy="10"
        r="7"
        fill="none"
        stroke={style.color}
        strokeWidth="3"
        strokeDasharray={side === "defense" ? "5.5 3.1" : undefined}
      />
    </svg>
  );
}

/**
 * The palette that opens with the Tokens tool: search, agents grouped by role, a side switch and the chosen agent's four
 * abilities. Click an item to arm it (then click the map, repeatedly, until Escape) or drag it onto the map.
 * It mounts over the board area and listens for drops on that area.
 */
export function TokenPalette() {
  const open = useAppStore((state) => state.activeToolId === TOKEN_TOOL_ID);
  return open ? <PaletteBody /> : null;
}

function PaletteBody() {
  const rootRef = useRef<HTMLElement>(null);
  const searchId = useId();
  const query = usePaletteStore((s) => s.query);
  const side = usePaletteStore((s) => s.side);
  const chosen = usePaletteStore((s) => s.agent);
  const armed = usePaletteStore((s) => s.armed);
  const { setQuery, setSide, toggleArmed, chooseAgent, arm } = usePaletteStore.getState();
  const tokenCount = useAppStore((state) => state.board?.items.filter((i) => i.kind === "token").length ?? 0);
  const setActiveTool = useAppStore((state) => state.setActiveTool);

  const groups = useMemo(() => groupAgentsByRole(listAgents(), query), [query]);
  const chosenAgent = chosen ? getAgentByName(chosen) : undefined;

  // Escape stops placing. Closing the palette (another tool) disarms, so a stale item cannot place later.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && usePaletteStore.getState().armed) {
        event.preventDefault();
        arm(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      arm(null);
    };
  }, [arm]);

  // Drops on the board area (this panel's parent) place the dragged item at the drop point.
  useEffect(() => {
    const area = rootRef.current?.parentElement;
    if (!area) return;
    const inside = (target: EventTarget | null) =>
      target instanceof Node && rootRef.current?.contains(target);
    const onOver = (event: DragEvent) => {
      if (!hasDragItem(event.dataTransfer) || inside(event.target)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    };
    const onDrop = (event: DragEvent) => {
      if (!hasDragItem(event.dataTransfer) || inside(event.target)) return;
      event.preventDefault();
      dropOnBoard(event);
    };
    area.addEventListener("dragover", onOver);
    area.addEventListener("drop", onDrop);
    return () => {
      area.removeEventListener("dragover", onOver);
      area.removeEventListener("drop", onDrop);
    };
  }, []);

  const placeAtCentre = () => {
    const at = viewCentreInGame();
    if (armed && at) placeToken(armed, side, at);
  };

  const itemProps = (item: PlaceableItem) => ({
    "aria-pressed": sameItem(armed, item),
    draggable: true,
    onClick: () => toggleArmed(item),
    onDragStart: (event: React.DragEvent) => {
      writeDragItem(event.dataTransfer, item);
      chooseAgent(item.agent);
    },
  });

  const armedAgent = armed ? getAgentByName(armed.agent) : undefined;
  const armedName = armed
    ? armed.token_type === "agent"
      ? (armedAgent?.name ?? armed.agent)
      : `${armedAgent?.name ?? armed.agent} ${armedAgent ? (getAbility(armedAgent, armed.slot)?.name ?? "") : ""}`.trim()
    : "";

  return (
    <aside ref={rootRef} className={styles.palette} aria-label="Token palette" data-testid="token-palette">
      <header className={styles.header}>
        <h2 className={styles.title}>Tokens</h2>
        <span className={styles.count} data-testid="token-count" role="status">
          {tokenCount} on the board
        </span>
        <button
          type="button"
          className={styles.close}
          onClick={() => setActiveTool(null)}
          aria-label="Close token palette"
          title="Close (V)"
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path d="m4 4 8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
      </header>

      <div className={styles.controls}>
        <div className={styles.sideSwitch} role="radiogroup" aria-label="Side of new tokens">
          {(["attack", "defense"] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={side === value}
              aria-label={`${SIDE_STYLES[value].label} tokens`}
              className={styles.sideOption}
              onClick={() => setSide(value)}
              title={`New tokens are ${value === "attack" ? "attackers" : "defenders"}`}
            >
              <SideIcon side={value} />
              {SIDE_STYLES[value].label}
            </button>
          ))}
        </div>
        <label htmlFor={searchId} className="visually-hidden">
          Search agents and abilities
        </label>
        <input
          id={searchId}
          type="search"
          className={styles.search}
          placeholder="Search agents and abilities"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          autoComplete="off"
          spellCheck={false}
          data-testid="token-search"
        />
      </div>

      <div className={styles.scroll}>
        {chosenAgent ? (
          <section className={styles.abilities} aria-label={`${chosenAgent.name} abilities`}>
            <h3 className={styles.sectionTitle}>
              {chosenAgent.name} <span className={styles.muted}>abilities</span>
            </h3>
            <ul className={styles.abilityList}>
              {PLACEABLE_SLOTS.map((slot) => {
                const ability = getAbility(chosenAgent, slot);
                if (!ability) return null;
                const shape = getAbilityShape(chosenAgent.name, slot).shape;
                const item: PlaceableItem = { token_type: "ability", agent: chosenAgent.name, slot };
                return (
                  <li key={slot}>
                    <button
                      type="button"
                      className={styles.ability}
                      {...itemProps(item)}
                      title={shape === "none" ? ability.name : `${ability.name} - ${APPROXIMATE_SIZE_NOTE}`}
                      aria-label={`${SLOT_LABELS[slot]}: ${ability.name}`}
                    >
                      <AbilityFace agent={chosenAgent} slot={slot} iconUrl={ability.iconUrl} size={26} />
                      <span className={styles.abilityText}>
                        <span className={styles.abilityName}>{ability.name}</span>
                        <span className={styles.abilitySlot}>
                          {SLOT_LABELS[slot]}
                          {shape !== "none" ? ` - ${SHAPE_WORDS[shape]}` : ""}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <p className={styles.hint}>{APPROXIMATE_SIZE_NOTE}</p>
          </section>
        ) : null}

        {groups.length === 0 ? (
          <p className={styles.empty}>No agent or ability matches "{query}".</p>
        ) : (
          groups.map(({ role, agents }) => (
            <section key={role} className={styles.group} aria-label={role}>
              <h3 className={styles.sectionTitle}>{role}</h3>
              <ul className={styles.agentGrid}>
                {agents.map((agent) => {
                  const item: PlaceableItem = { token_type: "agent", agent: agent.name };
                  return (
                    <li key={agent.id}>
                      <button
                        type="button"
                        className={styles.agent}
                        {...itemProps(item)}
                        aria-label={agent.name}
                        title={`${agent.name} - click, then click the map, or drag onto the map`}
                        data-chosen={chosenAgent?.id === agent.id}
                      >
                        <AgentFace agent={agent} size={36} />
                        <span className={styles.agentName}>{agent.name}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}
      </div>

      <footer className={styles.footer} aria-live="polite">
        {armed ? (
          <>
            <span className={styles.armedText}>
              Placing <strong>{armedName}</strong>. Click the map. <kbd>Esc</kbd> stops.
            </span>
            <button type="button" className={styles.footerButton} onClick={placeAtCentre}>
              Place at centre
            </button>
            <button type="button" className={styles.footerButton} onClick={() => arm(null)}>
              Stop
            </button>
          </>
        ) : (
          <span className={styles.armedText}>
            Pick an agent or ability, then click the map, or drag it there.
          </span>
        )}
      </footer>
    </aside>
  );
}
