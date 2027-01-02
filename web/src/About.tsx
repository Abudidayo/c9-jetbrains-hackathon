import { useRef, useState } from "react";
import { Popover } from "./review/Popover";

/**
 * What a visitor to the sample may want to know, one click away so the pages stay free of notes (D-065): that the
 * games are invented, and on the hosted site that changes don't last. The Riot Games notice is a condition of the
 * "Legal Jibber Jabber" policy, so its words stay as the policy gives them.
 */
export function About({ hosted }: { hosted: boolean }) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  return (
    <>
      <button ref={button} type="button" className="app-sign-out" aria-haspopup="dialog" aria-expanded={open}
        onClick={() => setOpen(!open)}>About</button>
      {open && (
        <Popover anchor={button} side="down" label="About Team Scouter" className="app-about popup-surface" close={(refocus) => {
          setOpen(false);
          if (refocus) button.current?.focus();
        }}>
          <p>These are sample games. The players and results are invented.</p>
          {hosted && (
            <>
              <p>Changes you make here are temporary.</p>
              <p className="app-about-legal">
                Team Scouter was created under Riot Games' "Legal Jibber Jabber" policy using assets owned by Riot
                Games. Riot Games does not endorse or sponsor this project.
              </p>
            </>
          )}
        </Popover>
      )}
    </>
  );
}
