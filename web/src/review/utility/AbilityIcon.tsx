import { useState } from "react";
import type { AbilityInfo } from "../../map";

/**
 * The ability's icon when it is installed, else nothing: the name always sits beside it. A mark on the map, with no
 * name beside it, shows the name's first letters instead.
 */
export function AbilityIcon({ info, letters = false }: { info: AbilityInfo; letters?: boolean }) {
  const [broken, setBroken] = useState<string>();
  if (info.iconUrl && broken !== info.iconUrl) {
    return <img className="utility-icon" src={info.iconUrl} alt="" draggable={false}
      onError={() => setBroken(info.iconUrl)} />;
  }
  if (!letters) return null;
  // A word with no letter, such as the slash in "Nebula / Dissipate", gives no initial.
  const words = info.name.split(/\s+/).filter((word) => /\p{L}/u.test(word));
  const initials = words.map((word) => word[0]).join("").slice(0, 2).toUpperCase();
  return <span className="utility-icon-letters" aria-hidden="true">{initials}</span>;
}
