import { describe, expect, it, vi } from "vitest";
import { findTeamLogo, normaliseTeamName, teamInitials, teamLogo, teamLogoEntries } from "./teamLogos";

// Cloud9's logo is installed; Team Liquid's is not.
vi.mock(import("./installedLogos"), () => ({ installedTeamLogos: { "188": "/logos/cloud9.png" } }));

describe("the logo list", () => {
  it("covers each league's partner teams once, with a vlr.gg logo for each", () => {
    expect(teamLogoEntries.length).toBeGreaterThanOrEqual(48);
    expect(new Set(teamLogoEntries.map((team) => team.vlrTeamId)).size).toBe(teamLogoEntries.length);
    for (const team of teamLogoEntries) {
      expect(Number.isInteger(team.vlrTeamId) && team.vlrTeamId > 0).toBe(true);
      expect(new URL(team.logoUrl).origin).toBe("https://owcdn.net");
      expect(team.logoUrl).toMatch(/\.png$/);
    }
  });

  it("never gives two teams the same name or alias", () => {
    const owners = new Map<string, string>();
    for (const team of teamLogoEntries) {
      for (const name of [team.name, ...team.aliases]) {
        const key = normaliseTeamName(name);
        expect(owners.get(key) ?? team.name, `${name} is on two teams`).toBe(team.name);
        owners.set(key, team.name);
      }
    }
  });

  it("includes the teams of the invented sample", () => {
    expect(findTeamLogo("Cloud9")?.vlrTeamId).toBe(188);
    expect(findTeamLogo("Team Liquid")?.vlrTeamId).toBe(474);
  });
});

describe("finding a team by name", () => {
  it("ignores case, spaces, punctuation and accents", () => {
    for (const name of ["cloud9", " CLOUD 9 ", "Cloud-9", "Cloud.9"]) expect(findTeamLogo(name)?.name).toBe("Cloud9");
    expect(findTeamLogo("leviatan")?.name).toBe("Leviatán");
    expect(findTeamLogo("KRU Esports")?.name).toBe("KRÜ Esports");
    expect(findTeamLogo("Na'Vi")?.name).toBe("Natus Vincere");
    expect(findTeamLogo("gen g")?.name).toBe("Gen.G");
  });

  it("matches with or without an Esports or Gaming suffix", () => {
    expect(findTeamLogo("FUT")?.name).toBe("FUT Esports");
    expect(findTeamLogo("G2")?.name).toBe("G2 Esports");
    expect(findTeamLogo("Sentinels Esports")?.name).toBe("Sentinels");
    expect(findTeamLogo("Paper Rex e-sports")?.name).toBe("Paper Rex");
    expect(findTeamLogo("EDward")?.name).toBe("EDward Gaming");
  });

  it("matches a suffix written without a space, in either direction", () => {
    expect(findTeamLogo("FUTEsports")?.name).toBe("FUT Esports");
    expect(findTeamLogo("FUT Esports")?.name).toBe("FUT Esports");
    expect(findTeamLogo("G2Esports")?.name).toBe("G2 Esports");
    expect(findTeamLogo("EDwardGaming")?.name).toBe("EDward Gaming");
    expect(findTeamLogo("EDward-Gaming")?.name).toBe("EDward Gaming");
    expect(findTeamLogo("BilibiliGaming")?.name).toBe("Bilibili Gaming");
    expect(findTeamLogo("PaperRexEsports")?.name).toBe("Paper Rex");
    expect(findTeamLogo("Sentinels E-Sports")?.name).toBe("Sentinels");
    expect(findTeamLogo("SentinelsEsport")?.name).toBe("Sentinels");
    expect(findTeamLogo("FUTEsportsGaming")?.name).toBe("FUT Esports");
    expect(findTeamLogo("Esports")).toBeUndefined();
    expect(findTeamLogo("Gaming")).toBeUndefined();
  });

  it("matches an alias", () => {
    expect(findTeamLogo("C9")?.name).toBe("Cloud9");
    expect(findTeamLogo("C9 GC")?.name).toBe("Cloud9");
    expect(findTeamLogo("Liquid")?.name).toBe("Team Liquid");
    expect(findTeamLogo("Guangzhou Huadu Bilibili Gaming")?.name).toBe("Bilibili Gaming");
  });

  it("finds nothing for a team that isn't on the list or has no name", () => {
    expect(findTeamLogo("Practice Red")).toBeUndefined();
    expect(findTeamLogo("Cloud")).toBeUndefined();
    expect(findTeamLogo("Esports")).toBeUndefined();
    expect(findTeamLogo("")).toBeUndefined();
    expect(findTeamLogo("  ")).toBeUndefined();
    expect(findTeamLogo(null)).toBeUndefined();
  });
});

describe("the installed logo", () => {
  it("is the installed picture for a team on the list", () => {
    expect(teamLogo("Cloud9")).toEqual({ src: "/logos/cloud9.png", invert: false });
  });

  it("is missing for a team whose logo isn't installed, or that isn't on the list", () => {
    expect(teamLogo("Team Liquid")).toBeUndefined();
    expect(teamLogo("Practice Red")).toBeUndefined();
  });
});

it("gives up to two initials, and none without a name", () => {
  expect(teamInitials("Practice Red")).toBe("PR");
  expect(teamInitials("The Long Team Name")).toBe("TL");
  expect(teamInitials("Ölund")).toBe("Ö");
  expect(teamInitials("  ")).toBe("");
  expect(teamInitials(null)).toBe("");
});
