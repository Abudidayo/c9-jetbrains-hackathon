import type { MatchTimeline } from "@/contract/match-timeline";
import { hasExtension } from "./files";
import { ImportError, type MatchImporter } from "./types";

const EXTENSIONS = [".vrf"];

/**
 * Placeholder for the replay converter (C9-12), so the drop zone already recognises the type and says so plainly.
 * The converter will replace only `import` here: it parses the replay in the browser (WebAssembly, the file never
 * leaves the machine), downsamples the 128 Hz positions, maps them to a MatchTimeline with `source.kind: "vrf"`,
 * `synthetic: false` and null player names, and throws `unsupported_game_version` for a game build it does not know.
 * Nothing is read from the file until then.
 */
const vrfImporter: MatchImporter = {
  id: "vrf",
  label: "Replay file",
  extensions: EXTENSIONS,
  note: "not supported yet in this build",
  accepts: (file) => hasExtension(file, EXTENSIONS),
  import(): Promise<MatchTimeline> {
    return Promise.reject(
      new ImportError("unsupported_file", "Replay files (.vrf) are not supported yet in this build."),
    );
  },
};

export default vrfImporter;
