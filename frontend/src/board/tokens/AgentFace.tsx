import { mapImagesEnabled, type AbilitySlot, type AgentInfo } from "@/maps";
import { SLOT_LETTERS, discColor, initials } from "./sideStyle";
import styles from "./TokenPalette.module.css";

/** A round picture of an agent or ability for the palette. Without Riot art (images off) it is a lettered disc. */
export function Face({
  name,
  iconUrl,
  label,
  size,
}: {
  name: string;
  iconUrl: string | null | undefined;
  label: string;
  size: number;
}) {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.38) };
  if (!mapImagesEnabled() || !iconUrl) {
    return (
      <span className={styles.face} style={{ ...style, background: discColor(name) }} aria-hidden="true">
        {label}
      </span>
    );
  }
  return (
    <img
      className={styles.faceImage}
      style={{ width: size, height: size }}
      src={iconUrl}
      crossOrigin="anonymous"
      alt=""
      width={size}
      height={size}
      draggable={false}
      loading="lazy"
    />
  );
}

export const AgentFace = ({ agent, size }: { agent: AgentInfo; size: number }) => (
  <Face name={agent.name} iconUrl={agent.iconSmallUrl} label={initials(agent.name)} size={size} />
);

export const AbilityFace = ({
  agent,
  slot,
  iconUrl,
  size,
}: {
  agent: AgentInfo;
  slot: Exclude<AbilitySlot, "Passive">;
  iconUrl: string | null | undefined;
  size: number;
}) => <Face name={`${agent.name}:${slot}`} iconUrl={iconUrl} label={SLOT_LETTERS[slot]} size={size} />;
