import { describe, expect, it, vi, afterEach } from "vitest";
import { checkFileReputation, normalizeSha256 } from "../src/tools/file-reputation";
import { findTool } from "../src/tools/registry";
const H="275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f";
afterEach(()=>vi.unstubAllGlobals());
describe("file_reputation",()=>{
 it("manifest free security",()=>{const t=findTool("file_reputation")!;expect(t.family).toBe("security");expect(t.baseCredits).toBe(0);expect(t.description).toMatch(/Unknown does not mean safe/);});
 it("validates hash",()=>expect(()=>normalizeSha256("x")).toThrow(/64/));
 it("CIRCL known malicious",async()=>{
  vi.stubGlobal("fetch",vi.fn(async()=>new Response(JSON.stringify({KnownMalicious:"malshare.com","hashlookup:trust":0,FileName:"eicar.com"}),{status:200})));
  const r:any=await checkFileReputation({sha256:H},{} as any);
  expect(r.verdict).toBe("known_malware");expect(r.safe).toBe(false);expect(r.sources).toHaveLength(1);expect(r.disclaimer).toMatch(/Unknown does not mean safe/);
 });
 it("unknown is not safe",async()=>{
  vi.stubGlobal("fetch",vi.fn(async()=>new Response("{}",{status:404})));
  const r:any=await checkFileReputation({sha256:"0".repeat(64)},{} as any);
  expect(r.verdict).toBe("unknown");expect(r.safe).toBe(false);
 });
});
