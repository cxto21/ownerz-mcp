import { describe, expect, it } from "vitest";
import {
  addRound, createScorekeeper, newMatch, rejoinPlayer, rejoinScore,
  sanitizeScorekeeper, undoScorekeeper,
} from "../src/scorekeeper";
import { chinchonScorekeeperPage } from "../src/scorekeeper-page";
import { everydayTool } from "../src/everyday-definitions";
import { webCatalog } from "../src/app-catalog";
import { seoToolBySlug } from "../src/seo-landings";

describe("chinchon scorekeeper logic", () => {
  it("adds rounds, menos diez, elimination and last-standing winner", () => {
    let s = createScorekeeper(["Ana", "Ben", "Cid"], 100);
    s = addRound(s, { p1: -10, p2: 30, p3: 25 });
    expect(s.players.map((p) => p.total)).toEqual([-10, 30, 25]);
    s = addRound(s, { p1: 10, p2: 70, p3: 80 });
    expect(s.players[1].eliminated).toBe(true);
    expect(s.players[2].eliminated).toBe(true);
    expect(s.winnerIds).toEqual(["p1"]);
    expect(s.rounds).toHaveLength(2);
  });

  it("chinchon wins instantly regardless of totals", () => {
    let s = createScorekeeper(["Ana", "Ben"], 50);
    s = addRound(s, { p1: 40, p2: 0 }, "p2");
    expect(s.winnerIds).toEqual(["p2"]);
    expect(s.events.join(" ")).toContain("chinchon and wins instantly");
  });

  it("rejoin rules: highest active and limit minus 10, undo restores", () => {
    let s = createScorekeeper(["Ana", "Ben", "Cid"], 100);
    s = addRound(s, { p1: 20, p2: 60, p3: 100 });
    expect(s.players[2].eliminated).toBe(true);
    expect(rejoinScore(s, "p3")).toBe(60);
    const rejoined = rejoinPlayer(s, "p3");
    expect(rejoined.players[2]).toMatchObject({ total: 60, eliminated: false, rejoins: 1 });
    expect(undoScorekeeper(rejoined).players[2].eliminated).toBe(true);
    const alt = { ...s, rejoinRule: "limit-minus-10" as const };
    expect(rejoinScore(alt, "p3")).toBe(90);
  });

  it("all over limit: lowest total wins; new match keeps players", () => {
    let s = createScorekeeper(["Ana", "Ben"], 50);
    s = addRound(s, { p1: 55, p2: 70 });
    expect(s.winnerIds).toEqual(["p1"]);
    const fresh = newMatch(s);
    expect(fresh.players.map((p) => p.total)).toEqual([0, 0]);
    expect(fresh.rounds).toHaveLength(0);
    expect(fresh.limit).toBe(50);
  });

  it("keeps eight named players and allows duplicate names", () => {
    const names = ["Ana", "Ben", "Cid", "Dee", "Eli", "Fay", "Gil", "Ana"];
    const s = createScorekeeper(names, 100);
    expect(s.players.map((p) => p.name)).toEqual(names);
    const restored = sanitizeScorekeeper(JSON.parse(JSON.stringify(s)));
    expect(restored.players.map((p) => p.name)).toEqual(names);
    const trimmed = createScorekeeper(["  Ana   Maria  ", "   "], 100);
    expect(trimmed.players.map((p) => p.name)).toEqual(["Ana Maria", "Player 2"]);
  });

  it("sanitizes persisted state and caps players", () => {
    const s = sanitizeScorekeeper({
      limit: 9999,
      players: Array.from({ length: 12 }, (_, i) => ({ name: `P${i}`, total: "x" })),
      rounds: "nope",
    });
    expect(s.limit).toBe(500);
    expect(s.players).toHaveLength(8);
    expect(s.rounds).toEqual([]);
  });
});

describe("chinchon surface", () => {
  it("catalog, SEO and page are local/free with all controls", () => {
    expect(everydayTool("chinchon_scorekeeper")).toMatchObject({ kind: "local", family: "games" });
    const card = webCatalog().find((t) => t.id === "chinchon_scorekeeper")!;
    expect(card).toMatchObject({ execution: "local", privacyLevel: "local", baseCredits: 0 });
    expect(seoToolBySlug("chinchon-scorekeeper")?.id).toBe("chinchon_scorekeeper");
    const page = chinchonScorekeeperPage();
    for (const marker of [
      "LOCAL · FREE · NO SIGNUP", "Menos diez", "Chinchon", "Rejoin (reenganche)",
      "Save round", "Undo", "New match", "History", "ownerz.chinchon.v1",
      "50,70,100,150", "-10,-5,0,5,10,15,20,25,30",
      // Player setup is in the match, not hidden in a disclosure:
      "Name each player", "2 players", "8 players", "+ Add player",
      'data-preset="2"', 'data-preset="3"', 'data-preset="4"',
      'data-preset="6"', 'data-preset="8"', "of 8 players",
      "Tap a name on any card below to edit it", "name-input",
      'data-rename=', 'maxlength="24"', "tap to edit",
      "remove-player", "Two players share the name",
    ]) expect(page).toContain(marker);
    expect(page).not.toContain("chinchon.ar");
    expect(page).not.toContain("playerSettings");
    expect(page).not.toContain("Players and rules");
  });
});
