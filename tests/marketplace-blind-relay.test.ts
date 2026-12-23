import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
describe("marketplace blind relay roadmap",()=>{
 it("routes and commission",()=>{const i=readFileSync("src/index.ts","utf8");expect(i).toContain("/marketplace");expect(i).toContain("/blind-relay");expect(readFileSync("src/marketplace.ts","utf8")).toContain("2.1%")});
 it("trial mainnet guards",()=>{const c=readFileSync("src/core.ts","utf8");expect(c).toContain("max 200 grants/day");expect(c).toContain("14-day expiry")});
 it("migration",()=>{expect(readFileSync("migrations/0044_marketplace_blind_relay.sql","utf8")).toContain("blind_relay_messages")});
});
