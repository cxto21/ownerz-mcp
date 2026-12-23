import { describe, expect, it } from "vitest";
import { TOOLS, findTool } from "../src/catalog";
import type { ToolManifest } from "../src/tools/types";
import {
  ToolProjectionDriftError,
  ToolProjectionError,
  assertToolProjections,
  projectAgentCardSkill,
  projectCatalogTool,
  projectErc8257Pricing,
  projectMcpTool,
  projectOpenApiPathItem,
  projectOpenApiPaymentInfo,
  projectQuotePriceFields,
  projectToolPrice,
  projectToolProjections,
  toolPriceKind,
  validateToolManifestSet,
  validateToolProjections,
} from "../src/tool-projections";

const ORIGIN = "https://ownerz.naiamstudio.com";

function tool(id: string): ToolManifest {
  const found = findTool(id);
  if (!found) throw new Error(`missing catalog tool ${id}`);
  return found;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

describe("canonical tool price", () => {
  it("projects a variable price with base, variable unit, and estimated USD reference", () => {
    const price = projectToolPrice(tool("pdf_to_text"));
    expect(price).toMatchObject({
      kind: "variable",
      currency: "OWNERZ_CREDIT",
      asset: "ownerz:credit",
      protocol: "ownerz-prepaid-credits",
      baseCredits: 10,
      variableCredits: 2,
      variableUnit: "100 KB",
      baseUsdReference: 0.1,
      variableUsdReference: 0.02,
      creditsPerUsdc: 100,
      usdPerCredit: 0.01,
      priceLabel: "from 10 credits (~$0.10) + 2 credits per 100 KB",
      quoteBeforeCharge: true,
      exactCreditsRequireQuote: true,
      exactCredits: null,
      usdReferenceIsEstimate: true,
    });
    expect(price.note).toContain("not redeemable");
  });

  it("labels only base 0 + variable 0 as free, and fixed prices without 'from'", () => {
    expect(toolPriceKind(tool("secret_scan"))).toBe("free");
    expect(projectToolPrice(tool("secret_scan"))).toMatchObject({
      kind: "free",
      priceLabel: "Free (~$0)",
      exactCredits: 0,
      exactCreditsRequireQuote: false,
    });
    expect(projectToolPrice(tool("invoice_pdf"))).toMatchObject({
      kind: "fixed",
      priceLabel: "8 credits (~$0.08)",
      exactCredits: 8,
      exactCreditsRequireQuote: false,
    });
  });

  it("never labels a base-0 variable tool free (proton_translate)", () => {
    const translate = tool("proton_translate");
    expect(translate.baseCredits).toBe(0);
    expect(translate.variableCredits).toBeGreaterThan(0);
    const price = projectToolPrice(translate);
    expect(price.kind).toBe("variable");
    expect(price.priceLabel).not.toMatch(/^free/i);
    expect(price.priceLabel).toContain("1 credit per");
    expect(price.exactCredits).toBeNull();
  });

  it("recomputes derived fields instead of trusting supplied copies", () => {
    const stale = { ...tool("pdf_to_text"), baseUsdReference: 9.99, priceLabel: "Free (~$0)" };
    const price = projectToolPrice(stale);
    expect(price.baseUsdReference).toBe(0.1);
    expect(price.priceLabel).toContain("10 credits");
  });
});

describe("surface projections from one manifest", () => {
  it("keeps catalog, MCP, OpenAPI, ERC-8257, and agent-card prices identical", () => {
    const pdf = tool("pdf_to_text");
    const bundle = projectToolProjections(pdf, ORIGIN, { quotedCredits: 14 });
    const label = bundle.catalog.priceLabel;

    expect(bundle.catalog).toMatchObject({
      id: "pdf_to_text",
      slug: "pdf-to-text",
      endpoint: `${ORIGIN}/api/tools/pdf_to_text`,
      manifestUrl: `${ORIGIN}/.well-known/ai-tool/pdf-to-text.json`,
      baseCredits: 10,
      variableCredits: 2,
    });
    expect(bundle.mcp.name).toBe("pdf_to_text");
    expect(bundle.mcp.description).toContain(label);
    expect(bundle.mcp._meta["io.ownerz/price"]).toEqual(bundle.catalog.price);
    expect(Object.keys(bundle.mcp.inputSchema.properties)).toEqual(Object.keys(pdf.input));

    const operation = bundle.openapi.pathItem["/api/tools/pdf_to_text"].post;
    expect(operation.operationId).toBe("run_pdf_to_text");
    expect(operation["x-payment-info"]).toEqual(bundle.openapi.paymentInfo);
    expect(bundle.openapi.paymentInfo).toMatchObject({
      protocol: "ownerz-prepaid-credits",
      currency: "OWNERZ_CREDIT",
      quoteBeforeCharge: true,
      exactCredits: null,
      exactCreditsRequireQuote: true,
      quoteEndpoint: `${ORIGIN}/api/quote`,
      x402: { live: false, status: "not_live" },
    });
    expect(operation.responses["402"].description).toContain("not an x402 payment challenge");

    expect(bundle.erc8257Pricing.pricingMode).toBe("prepaid_credits");
    expect(bundle.erc8257Pricing.pricingModeHint).toBe(1);
    expect(bundle.erc8257Pricing.pricing[0]).toMatchObject({
      amount: "10",
      amountIsBaseOnly: true,
      asset: "ownerz:credit",
      protocol: "ownerz-prepaid-credits",
      variable: { credits: 2, unit: "100 KB", usdReference: 0.02 },
      priceLabel: label,
    });
    expect(bundle.erc8257Pricing["io.ownerz.pricing"].x402).toMatchObject({
      live: false,
      status: "not_live",
    });

    expect(bundle.agentCardSkill.id).toBe("pdf_to_text");
    expect(bundle.agentCardSkill.description).toContain(label);
    expect(bundle.agentCardSkill["io.ownerz.price"]).toEqual(bundle.catalog.price);

    expect(bundle.quotePriceFields).toMatchObject({
      tool_id: "pdf_to_text",
      credits: 14,
      price_label: "14 credits (~$0.14)",
      usd_reference: 0.14,
      currency: "OWNERZ_CREDIT",
    });

    expect(validateToolProjections(pdf, bundle, ORIGIN)).toMatchObject({ ok: true, issues: [] });
    expect(assertToolProjections(pdf, clone(bundle), ORIGIN).ok).toBe(true);
  });

  it("emits no payable x402 field on any surface", () => {
    for (const id of ["pdf_to_text", "invoice_pdf", "secret_scan", "context_search"]) {
      const serialized = JSON.stringify(projectToolProjections(tool(id), ORIGIN));
      expect(serialized).not.toContain("payTo");
      expect(serialized).not.toContain("amountAtomic");
      expect(serialized).not.toContain('"recipient"');
      expect(serialized).not.toContain('"live":true');
      expect(serialized).toContain('"status":"not_live"');
    }
  });

  it("projects free and fixed exact credits into x-payment-info and ERC-8257", () => {
    const freeInfo = projectOpenApiPaymentInfo(tool("secret_scan"), ORIGIN);
    expect(freeInfo.exactCredits).toBe(0);
    expect(freeInfo.exactCreditsRequireQuote).toBe(false);
    expect(projectErc8257Pricing(tool("secret_scan"))).toMatchObject({
      pricingMode: "free",
      pricingModeHint: 0,
    });

    const fixedInfo = projectOpenApiPaymentInfo(tool("invoice_pdf"), ORIGIN);
    expect(fixedInfo.exactCredits).toBe(8);
    expect(projectErc8257Pricing(tool("invoice_pdf")).pricing[0]).toMatchObject({
      amount: "8",
      amountIsBaseOnly: false,
    });
  });

  it("gives local tools no hosted OpenAPI operation and a local endpoint", () => {
    const local = tool("context_search");
    expect(local.execution).toBe("local");
    expect(projectOpenApiPathItem(local, ORIGIN)).toEqual({});
    expect(projectCatalogTool(local, ORIGIN).endpoint).toBe("local://ownerz-private-brain");
    expect(projectMcpTool(local, ORIGIN).description).toContain("Runs locally");
    expect(projectAgentCardSkill(local)["io.ownerz.execution"]).toBe("local");
    expect(projectOpenApiPaymentInfo(local, ORIGIN)).toMatchObject({
      execution: "local",
      exactCredits: 0,
      x402: { live: false, status: "not_live" },
    });
    const bundle = projectToolProjections(local, ORIGIN);
    expect(validateToolProjections(local, bundle, ORIGIN).ok).toBe(true);
  });

  it("carries gated availability into every surface description", () => {
    const gated: ToolManifest = { ...tool("invoice_pdf"), availability: "gated" };
    const bundle = projectToolProjections(gated, ORIGIN);
    expect(bundle.catalog.availability).toBe("gated");
    expect(bundle.mcp.description).toContain("Availability: gated");
    expect(bundle.openapi.paymentInfo.availability).toBe("gated");
    expect(bundle.agentCardSkill.description).toContain("Availability: gated");
    expect(validateToolProjections(gated, bundle, ORIGIN).ok).toBe(true);
  });
});

describe("quote price fields", () => {
  it("derives label and USD reference from the quoted credits", () => {
    expect(projectQuotePriceFields(tool("pdf_to_text"), 14)).toMatchObject({
      credits: 14,
      price_label: "14 credits (~$0.14)",
      price_kind: "variable",
      base_credits: 10,
      variable_credits: 2,
      variable_unit: "100 KB",
      usd_reference: 0.14,
      usd_reference_is_estimate: true,
      equivalence: expect.stringContaining("100 credits are priced at 1 USDC"),
      quote_before_charge: true,
    });
    expect(
      projectQuotePriceFields(tool("transcribe_video"), 23, { creditsIsMaximum: true }),
    ).toMatchObject({ credits: 23, credits_is_maximum: true, usd_reference: 0.23 });
    expect(projectQuotePriceFields(tool("secret_scan"), 0)).toMatchObject({
      credits: 0,
      price_label: "Free (~$0)",
      usd_reference: 0,
    });
  });

  it("rejects quoted credits that contradict the manifest price model", () => {
    expect(() => projectQuotePriceFields(tool("invoice_pdf"), 7)).toThrow(ToolProjectionError);
    expect(() => projectQuotePriceFields(tool("secret_scan"), 1)).toThrow(ToolProjectionError);
    expect(() => projectQuotePriceFields(tool("pdf_to_text"), 9)).toThrow(ToolProjectionError);
    expect(() => projectQuotePriceFields(tool("context_search"), 1)).toThrow(ToolProjectionError);
    expect(() => projectQuotePriceFields(tool("invoice_pdf"), 8, { creditsIsMaximum: true })).toThrow(
      ToolProjectionError,
    );
    expect(() => projectQuotePriceFields(tool("pdf_to_text"), 10.5)).toThrow(ToolProjectionError);
    expect(() => projectQuotePriceFields(tool("pdf_to_text"), -1)).toThrow(ToolProjectionError);
  });
});

describe("drift validator", () => {
  const pdf = () => tool("pdf_to_text");
  const bundle = () => clone(projectToolProjections(pdf(), ORIGIN, { quotedCredits: 14 })) as Record<string, any>;

  it("flags a hand-edited price on any single surface", () => {
    const catalogDrift = bundle();
    catalogDrift.catalog.baseCredits = 1;
    const report = validateToolProjections(pdf(), catalogDrift, ORIGIN);
    expect(report.ok).toBe(false);
    expect(report.issues).toContainEqual(
      expect.objectContaining({ surface: "catalog", field: "baseCredits", expected: 10, actual: 1 }),
    );

    const mcpDrift = bundle();
    mcpDrift.mcp._meta["io.ownerz/price"].priceLabel = "Free (~$0)";
    expect(validateToolProjections(pdf(), mcpDrift, ORIGIN).issues).toContainEqual(
      expect.objectContaining({ surface: "mcp", field: "_meta.io.ownerz/price.priceLabel" }),
    );

    const ercDrift = bundle();
    ercDrift.erc8257Pricing.pricing[0].amount = "1";
    ercDrift.erc8257Pricing.pricingModeHint = 2;
    const ercReport = validateToolProjections(pdf(), ercDrift, ORIGIN);
    expect(ercReport.issues.map((i) => i.field)).toContain("pricing[0].amount");
    expect(ercReport.issues.map((i) => i.field)).toContain("pricingModeHint");

    const skillDrift = bundle();
    skillDrift.agentCardSkill.description = "Extract text. Free!";
    expect(validateToolProjections(pdf(), skillDrift, ORIGIN).issues).toContainEqual(
      expect.objectContaining({ surface: "agentCardSkill", field: "description" }),
    );
  });

  it("flags x402 claimed live and payable x402 fields", () => {
    const live = bundle();
    live.openapi.paymentInfo.x402 = { live: true, status: "live", payTo: "0x0000000000000000000000000000000000000001" };
    const report = validateToolProjections(pdf(), live, ORIGIN);
    expect(report.ok).toBe(false);
    expect(report.issues.map((i) => i.code)).toContain("x402_claimed_live");
    expect(report.issues.map((i) => i.code)).toContain("x402_payable_field_present");
    expect(() => assertToolProjections(pdf(), live, ORIGIN)).toThrow(ToolProjectionDriftError);
  });

  it("flags quote fields whose USD reference disagrees with the credits", () => {
    const quoteDrift = bundle();
    quoteDrift.quotePriceFields.usd_reference = 0.01;
    const report = validateToolProjections(pdf(), quoteDrift, ORIGIN);
    expect(report.issues).toContainEqual(
      expect.objectContaining({
        surface: "quotePriceFields",
        field: "usd_reference",
        code: "quote_price_inconsistent",
        expected: 0.14,
        actual: 0.01,
      }),
    );

    const impossibleQuote = bundle();
    impossibleQuote.quotePriceFields.credits = 3;
    expect(validateToolProjections(pdf(), impossibleQuote, ORIGIN).issues).toContainEqual(
      expect.objectContaining({ surface: "quotePriceFields", field: "credits" }),
    );
  });

  it("flags missing surfaces and a hosted operation invented for a local tool", () => {
    const missing = bundle();
    delete missing.mcp;
    expect(validateToolProjections(pdf(), missing, ORIGIN).issues).toContainEqual(
      expect.objectContaining({ surface: "mcp", code: "missing_surface" }),
    );
    expect(validateToolProjections(pdf(), null, ORIGIN).ok).toBe(false);

    const local = tool("context_search");
    const localBundle = clone(projectToolProjections(local, ORIGIN)) as Record<string, any>;
    localBundle.openapi.pathItem = { "/api/tools/context_search": { post: { operationId: "run_context_search" } } };
    expect(validateToolProjections(local, localBundle, ORIGIN).issues).toContainEqual(
      expect.objectContaining({ surface: "openapi", field: "pathItem./api/tools/context_search" }),
    );
  });

  it("flags supplied derived fields that disagree with the manifest price", () => {
    const stale: ToolManifest = { ...pdf(), baseUsdReference: 9.99, priceLabel: "Free (~$0)" };
    const report = validateToolProjections(stale, projectToolProjections(stale, ORIGIN), ORIGIN);
    expect(report.ok).toBe(false);
    expect(report.issues.map((i) => i.code)).toContain("derived_field_drift");
    expect(report.issues.map((i) => i.code)).toContain("free_claim_contradicts_price");
  });

  it("bounds the issue report", () => {
    const wrecked = bundle();
    wrecked.catalog = { price: {} };
    wrecked.mcp = { _meta: {} };
    wrecked.openapi = { paymentInfo: { price: {} }, pathItem: {} };
    wrecked.erc8257Pricing = { pricing: [{}], "io.ownerz.pricing": {} };
    wrecked.agentCardSkill = {};
    const report = validateToolProjections(pdf(), wrecked, ORIGIN);
    expect(report.ok).toBe(false);
    expect(report.issues.length).toBeLessThanOrEqual(100);
  });
});

describe("manifest validation", () => {
  it("fails closed on contradictory or unbounded manifests", () => {
    const base = tool("pdf_to_text");
    expect(() => projectToolPrice({ ...base, baseCredits: 1.5 })).toThrow(ToolProjectionError);
    expect(() => projectToolPrice({ ...base, baseCredits: -1 })).toThrow(ToolProjectionError);
    expect(() => projectToolPrice({ ...base, variableCredits: 1_000_001 })).toThrow(ToolProjectionError);
    expect(() => projectToolPrice({ ...base, id: "PDF To Text" })).toThrow(ToolProjectionError);
    expect(() => projectToolPrice({ ...base, description: "x".repeat(2_049) })).toThrow(ToolProjectionError);
    expect(() =>
      projectToolPrice({
        ...tool("context_search"),
        baseCredits: 5,
      }),
    ).toThrow(/local tools must declare 0/);
    expect(() =>
      projectToolPrice({
        ...base,
        input: Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`f${i}`, "x"])),
      }),
    ).toThrow(ToolProjectionError);
  });

  it("fails closed on non-origin URLs", () => {
    const base = tool("pdf_to_text");
    expect(() => projectCatalogTool(base, "https://ownerz.naiamstudio.com/app")).toThrow(ToolProjectionError);
    expect(() => projectCatalogTool(base, "https://user:pass@ownerz.naiamstudio.com")).toThrow(ToolProjectionError);
    expect(() => projectCatalogTool(base, "not a url")).toThrow(ToolProjectionError);
    expect(projectCatalogTool(base, `${ORIGIN}/`).endpoint).toBe(`${ORIGIN}/api/tools/pdf_to_text`);
  });
});

describe("whole catalog", () => {
  it("projects and validates every catalog tool from its manifest", () => {
    expect(TOOLS.length).toBeGreaterThan(30);
    for (const manifest of TOOLS) {
      const projections = projectToolProjections(manifest, ORIGIN);
      const report = validateToolProjections(manifest, projections, ORIGIN);
      // The one known supplied-label drift in the tree: the registry
      // derives "Free (~$0)" from baseCredits alone, which is wrong for
      // the base-0 variable-price proton_translate. The projection
      expect(report, manifest.id).toMatchObject({ ok: true, issues: [] });
    }
  });

  it("set validator catches duplicates and catalog has no label drift", () => {
    const set = validateToolManifestSet(TOOLS);
    expect(set.duplicateIds).toEqual([]);
    expect(set.duplicateSlugs).toEqual([]);
    expect(set.reports.filter((r) => !r.ok)).toEqual([]);
    expect(set.ok).toBe(true);

    const duplicated = validateToolManifestSet([tool("pdf_to_text"), tool("pdf_to_text")]);
    expect(duplicated.duplicateIds).toEqual(["pdf_to_text"]);
    expect(duplicated.ok).toBe(false);
  });
});
