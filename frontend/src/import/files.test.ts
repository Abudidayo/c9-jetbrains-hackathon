import { describe, expect, it } from "vitest";
import { formatBytes, hasExtension } from "./files";

describe("formatBytes", () => {
  it("is short and honest at every scale", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(950)).toBe("950 B");
    expect(formatBytes(1234)).toBe("1.2 KB");
    expect(formatBytes(96_000)).toBe("96 KB");
    expect(formatBytes(6_800_000)).toBe("6.8 MB");
    expect(formatBytes(50_000_000)).toBe("50 MB");
    expect(formatBytes(850_000_000)).toBe("850 MB");
    expect(formatBytes(2_500_000_000)).toBe("2.5 GB");
    expect(formatBytes(-1)).toBe("unknown size");
    expect(formatBytes(Number.NaN)).toBe("unknown size");
  });
});

describe("hasExtension", () => {
  it("matches the end of the name, ignoring case", () => {
    expect(hasExtension({ name: "a.JSON" }, [".json"])).toBe(true);
    expect(hasExtension({ name: "a.json.txt" }, [".json"])).toBe(false);
    expect(hasExtension({ name: "a.vrf" }, [".json", ".vrf"])).toBe(true);
  });
});
