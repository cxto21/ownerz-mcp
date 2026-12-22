import { describe, expect, it } from "vitest";
import { DESIGN_SYSTEM_CSS } from "../src/design-system";
import { NAVBAR_CSS } from "../src/navbar";

describe("original Ownerz design system", () => {
  it("uses the sampled ownerz.pages.dev palette, no drift colours", () => {
    for (const token of ["#02040a", "#050812", "#0c1220", "#eef3ff", "#7180a2", "rgba(91,112,168,.3)", "rgba(153,176,255,.9)"]) {
      expect(DESIGN_SYSTEM_CSS).toContain(token);
    }
    for (const drift of ["#8fd8ff", "#7dffd4", "#cdb8ff"]) {
      expect(NAVBAR_CSS.toLowerCase()).not.toContain(drift);
    }
  });
  it("ships inside the shared navbar CSS for every route", () => {
    expect(NAVBAR_CSS).toContain(DESIGN_SYSTEM_CSS);
    expect(NAVBAR_CSS).toContain("header.brand{position:sticky;top:0");
  });
});
