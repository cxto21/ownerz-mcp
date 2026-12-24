import { describe, expect, it } from "vitest";
import {
  completePrivacyBridgeIntent, createPrivacyBridgeIntent, getPrivacyBridgeIntent,
  planPrivacyBridge, privacyBridgeStatus, recordPrivacyBridgeBurn,
  PRIVACY_BRIDGE_PIN, PRIVACY_BRIDGE_SEPOLIA,
} from "../src/privacy-bridge";
import { webCatalog } from "../src/app-catalog";
import { appPage } from "../src/app-page";
import type { AuthContext, Env } from "../src/types";
import { readFileSync } from "node:fs";
// App/channel clients ship as KV assets (/assets/app.js, /assets/channel.js);
// surface assertions cover page HTML plus the client that runs on it.
const APP_CLIENT_JS = readFileSync(new URL("../src/app-client.js", import.meta.url), "utf8");
const CHANNEL_CLIENT_JS = readFileSync(new URL("../src/channel-client.js", import.meta.url), "utf8");

const enabled = { PRIVACY_BRIDGE_ENABLED: "true" } as Env;
const auth = { accountId: "acct_1" } as AuthContext;

function fakeEnv(extra: Record<string, unknown> = {}) {
  const rows: Record<string, unknown>[] = [];
  const DB = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async first() {
              if (sql.includes("COUNT(*)")) return { n: rows.length };
              if (sql.includes("idempotency_key = ?")) {
                return rows.find((r) => r.account_id === args[0] && r.idempotency_key === args[1]) ?? null;
              }
              return rows.find((r) => r.id === args[0] && r.account_id === args[1]) ?? null;
            },
            async all() { return { results: rows }; },
            async run() {
              if (sql.startsWith("INSERT")) {
                rows.push({
                  id: args[0], account_id: args[1], idempotency_key: args[2], direction: args[3],
                  evm_chain: args[4], amount_usd: args[5], amount_micro_usdc: args[6],
                  status: "created", burn_tx_hash: null, claim_tx_hash: null,
                  attestation_status: null, created_at: args[7], updated_at: args[8], network: args[9],
                });
              } else if (sql.includes("burn_tx_hash = ?")) {
                const row = rows.find((r) => r.id === args[2])!;
                row.burn_tx_hash = args[0]; row.status = "attestation_pending";
              } else if (sql.includes("claim_tx_hash = ?")) {
                const row = rows.find((r) => r.id === args[2])!;
                row.claim_tx_hash = args[0]; row.status = "completed";
              } else if (sql.includes("attestation_status = ?")) {
                const row = rows.find((r) => r.id === args[3])!;
                row.attestation_status = args[0]; row.status = args[1];
              }
              return { success: true };
            },
          };
        },
      };
    },
  };
  return { PRIVACY_BRIDGE_ENABLED: "true", DB, ...extra } as unknown as Env;
}

describe("privacy bridge live testnet", () => {
  it("status is live_testnet, and live mainnet when approved", () => {
    const status = privacyBridgeStatus(enabled);
    expect(status.status).toBe("live_testnet");
    expect(status.execution_enabled).toBe(true);
    expect(status.mainnet_enabled).toBe(false);
    const approved = privacyBridgeStatus({
      PRIVACY_BRIDGE_ENABLED: "true", PRIVACY_BRIDGE_MAINNET_APPROVED: "true",
    } as Env);
    expect(approved.status).toBe("live_testnet_and_mainnet");
    expect(approved.mainnet_enabled).toBe(true);
    expect(approved.gates_before_mainnet).toEqual([]);
    expect(approved.honest_limits.join("\n")).toContain("publicly linked");
    expect(approved.starknet_mainnet.inboundAnonymizer)
      .toBe("0x03a7e7f34e530f8ec00b1ff7eaca90a136311d9da7cb17a73203f813b56c86cb");
    expect(approved.evm_mainnet.base.chainId).toBe(8453);
    expect(approved.evm_mainnet.ethereum.chainId).toBe(1);
    expect(status.upstream.pinned.version).toBe(PRIVACY_BRIDGE_PIN.version);
    expect(status.starknet_sepolia.inboundAnonymizer).toBe(PRIVACY_BRIDGE_SEPOLIA.inboundAnonymizer);
    expect(privacyBridgeStatus({} as Env).status).toBe("gated_not_enabled");
  });

  it("builds an executable Base Sepolia plan with exact micro-USDC and pinned contracts", () => {
    const out = planPrivacyBridge(enabled, { direction: "evm_to_pool", evm_chain: "base_sepolia", amount_usd: "25.50" });
    expect(out.plan.executable).toBe(true);
    expect(out.plan.credits_charged).toBe(0);
    expect(out.plan.amount_micro_usdc).toBe("25500000");
    expect(out.plan.evm_chain_id).toBe(84532);
    expect(out.plan.contracts.anonymizer).toBe(PRIVACY_BRIDGE_SEPOLIA.inboundAnonymizer);
    expect(out.plan.contracts.evm_message_transmitter_v2).toBe("0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275");
    expect(out.plan.execution_descriptor.cctp.min_finality_threshold).toBe(2000);
    expect(out.plan.execution_descriptor.cctp.max_fee_micro_usdc).toBe("0");
    expect(out.plan.steps.join(" ")).toContain("never re-pay");
  });

  it("mainnet plan: Base/Ethereum CCTP to Starknet mainnet when approved", () => {
    const mainnetEnv = {
      PRIVACY_BRIDGE_ENABLED: "true", PRIVACY_BRIDGE_MAINNET_APPROVED: "true",
      MAINNET_USDC_ADDRESS: `0x${"33".repeat(32)}`,
      MAINNET_STRK_ADDRESS: `0x${"44".repeat(32)}`,
    } as unknown as Env;
    const out = planPrivacyBridge(mainnetEnv,
      { direction: "evm_to_pool", evm_chain: "base", amount_usd: "25" });
    expect(out.plan.is_mainnet).toBe(true);
    expect(out.plan.evm_chain_id).toBe(8453);
    expect(out.plan.evm_cctp_domain).toBe(6);
    expect(out.plan.starknet_network).toBe("mainnet");
    expect(out.plan.starknet_chain_id).toBe("SN_MAIN");
    expect(out.plan.starknet_chain_id_felt).toBe("0x534e5f4d41494e");
    expect(out.plan.starknet_cctp_domain).toBe(25);
    expect(out.plan.contracts.evm_usdc).toBe("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
    expect(out.plan.contracts.evm_token_messenger_v2)
      .toBe("0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d");
    expect(out.plan.contracts.starknet_usdc).toBe(`0x${"33".repeat(32)}`);
    expect(out.plan.contracts.pool)
      .toBe("0x040337b1af3c663e86e333bab5a4b28da8d4652a15a69beee2b677776ffe812a");
    expect(out.plan.contracts.anonymizer)
      .toBe("0x03a7e7f34e530f8ec00b1ff7eaca90a136311d9da7cb17a73203f813b56c86cb");
    expect(out.plan.execution_descriptor.iris_attestation_api)
      .toBe("https://iris-api.circle.com");
    expect(out.plan.execution_descriptor.starknet_rpc_url)
      .toBe("https://starknet-rpc.publicnode.com");
    expect(out.plan.execution_descriptor.pool_fee_strk).toBe("4.5");
    expect(out.plan.steps.join(" ")).toContain("real USDC");
    expect(out.plan.steps.join(" ")).toContain("publicly linked");
    const eth = planPrivacyBridge(mainnetEnv,
      { direction: "pool_to_evm", evm_chain: "ethereum", amount_usd: "5" });
    expect(eth.plan.evm_chain_id).toBe(1);
    expect(eth.plan.evm_cctp_domain).toBe(0);
    expect(eth.plan.contracts.evm_usdc).toBe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
    expect(eth.plan.contracts.anonymizer)
      .toBe("0x009067f35d2cab3cb933f3d78793660402026f8fa31e041ca2cab4a8e9a49092");
  });

  it("rejects mainnet chains until the approval flag is set", () => {
    expect(() => planPrivacyBridge(enabled, { evm_chain: "base", amount_usd: 25 }))
      .toThrowError(/PRIVACY_BRIDGE_MAINNET_APPROVED/);
    // Approved but Starknet mainnet token addresses unset: fail closed.
    const env = { PRIVACY_BRIDGE_ENABLED: "true", PRIVACY_BRIDGE_MAINNET_APPROVED: "true" } as Env;
    expect(() => planPrivacyBridge(env, { evm_chain: "base", amount_usd: 25 }))
      .toThrowError(/MAINNET_USDC_ADDRESS/);
  });

  it("mainnet intent lifecycle polls production Iris, credential network bound", async () => {
    const env = fakeEnv({
      PRIVACY_BRIDGE_MAINNET_APPROVED: "true",
      MAINNET_USDC_ADDRESS: `0x${"33".repeat(32)}`,
      MAINNET_STRK_ADDRESS: `0x${"44".repeat(32)}`,
    });
    const mainnetAuth = { accountId: "acct_1", network: "starknet-mainnet" } as AuthContext;
    const input = { direction: "evm_to_pool", evm_chain: "base", amount_usd: "5", idempotency_key: "m1" };
    // Sepolia credential cannot create a mainnet intent.
    await expect(createPrivacyBridgeIntent(env, auth, input))
      .rejects.toThrowError(/starknet-mainnet/);
    const created = await createPrivacyBridgeIntent(env, mainnetAuth, input);
    expect(created.intent.network).toBe("starknet-mainnet");
    expect(created.plan.is_mainnet).toBe(true);
    const burn = "0x" + "ab".repeat(32);
    await recordPrivacyBridgeBurn(env, mainnetAuth, created.intent.intent_id as string,
      { burn_tx_hash: burn });
    const polled = await getPrivacyBridgeIntent(env, mainnetAuth,
      created.intent.intent_id as string, {
        fetchFn: async (url) => {
          expect(String(url)).toContain("https://iris-api.circle.com/v2/messages/6?transactionHash=" + burn);
          return Response.json({ messages: [{ status: "complete", message: "0x1234", attestation: "0xabcd" }] });
        },
      });
    expect(polled.intent.status).toBe("attestation_ready");
  });

  it("rejects negative, oversized, and over-precise amounts", () => {
    for (const amount_usd of ["-5", "0.50", "1000.01", "1.1234567", "abc"]) {
      expect(() => planPrivacyBridge(enabled, { amount_usd }), amount_usd).toThrowError();
    }
  });

  it("catalog card is live and never a navbar item", () => {
    const tool = webCatalog().find((item) => item.id === "privacy_bridge");
    expect(tool?.availability).toBe("live");
    expect(tool?.runMode).toBe("panel");
    expect(tool?.description).toContain("publicly linked");
  });

  it("direction drives conditional fields and source/destination labels", () => {
    const tool = webCatalog().find((item) => item.id === "privacy_bridge");
    const params = Object.fromEntries((tool?.params ?? []).map((param) => [param.name, param]));
    // Destination address only applies pool -> EVM; inbound it must not
    // sit on screen labelled for the other direction.
    expect(params.evm_address.showWhen).toEqual({ param: "direction", equals: "pool_to_evm" });
    expect(params.evm_address.label).toBe("Destination EVM address");
    expect(params.evm_chain.labelByValue?.labels).toEqual({
      evm_to_pool: "Source EVM chain",
      pool_to_evm: "Destination EVM chain",
    });
    expect(params.amount_usd.labelByValue?.labels.pool_to_evm).toContain("unshield");
    const html = appPage("https://ownerz.naiamstudio.com") + APP_CLIENT_JS;
    expect(html).toContain("updateConditionalParams");
    expect(html).toContain('data-param-wrap=');
    expect(html).toContain('"showWhen":{"param":"direction","equals":"pool_to_evm"}');
    expect(html).not.toContain("Destination EVM address (pool to EVM)");
  });

  it("app panel never joins a possibly-undefined Privacy Bridge field", () => {
    const html = appPage("https://ownerz.naiamstudio.com") + APP_CLIENT_JS;
    expect(html).not.toContain("data.honest_limits.join");
    expect(html).not.toContain("data.gates_before_execution.join");
  });

  it("intent lifecycle: idempotent create, burn once, attestation, complete once", async () => {
    const env = fakeEnv();
    const input = { direction: "evm_to_pool", evm_chain: "base_sepolia", amount_usd: "5", idempotency_key: "k1" };
    const created = await createPrivacyBridgeIntent(env, auth, input);
    // The /app panel joins these arrays on every Privacy Bridge button;
    // the intent response must carry them (regression: undefined.join).
    expect(created.honest_limits.join("\n")).toContain("publicly linked");
    expect(created.gates_before_mainnet.join("\n")).toContain("PRIVACY_BRIDGE_MAINNET_APPROVED");
    const dup = await createPrivacyBridgeIntent(env, auth, input);
    expect(dup.honest_limits.join("\n")).toContain("publicly linked");
    expect(dup.duplicate).toBe(true);
    expect(dup.intent.intent_id).toBe(created.intent.intent_id);
    await expect(createPrivacyBridgeIntent(env, auth, { ...input, amount_usd: "6" }))
      .rejects.toThrowError(/different input/);

    const burn = "0x" + "ab".repeat(32);
    const intentId = created.intent.intent_id as string;
    await recordPrivacyBridgeBurn(env, auth, intentId, { burn_tx_hash: burn });
    await expect(recordPrivacyBridgeBurn(env, auth, intentId, { burn_tx_hash: "0x" + "cd".repeat(32) }))
      .rejects.toThrowError(/never re-pay/);

    const polled = await getPrivacyBridgeIntent(env, auth, intentId, {
      fetchFn: async (url) => {
        expect(String(url)).toContain("/v2/messages/6?transactionHash=" + burn);
        return Response.json({ messages: [{ status: "complete", message: "0x1234", attestation: "0xabcd" }] });
      },
    });
    expect(polled.intent.status).toBe("attestation_ready");
    // The popup claim consumes the attested bytes verbatim.
    expect(polled.attestation).toEqual({ status: "complete", message: "0x1234", attestation: "0xabcd" });

    const claim = "0x" + "ef".repeat(32);
    const done = await completePrivacyBridgeIntent(env, auth, intentId, { claim_tx_hash: claim });
    expect(done.intent.status).toBe("completed");
    const again = await completePrivacyBridgeIntent(env, auth, intentId, { claim_tx_hash: claim });
    expect(again.duplicate).toBe(true);
  });

  it("popup executes in the user wallets: burn, record, poll, claim, shield/unshield, resume", () => {
    const html = appPage("https://ownerz.naiamstudio.com") + APP_CLIENT_JS;
    // Inbound EVM burn + Starknet claim + shield; outbound unshield +
    // Starknet burn + EVM claim. Selectors verified against CCTP V2 ABI.
    for (const needle of [
      "pbRunBridge", "depositForBurn", "0x8e0250ee", "receiveMessage", "0x57ecfd28",
      "receive_message", "deposit_for_burn", "pbRecordBurn", "pbPollAttestation",
      "pbComplete", "resume_intent_id", "never re-pay",
      '{ type: "deposit"', '{ type: "withdraw"',
      "Refusing to sign", "84532", "11155111",
      "publicly linked", "My bridge intents",
    ]) expect(html, needle).toContain(needle);
    // Mainnet chain ids are offered only through the server plan, with
    // real-funds copy and the SN_MAIN Starknet switch.
    expect(html).toContain("8453:");
    expect(html).toContain("real USDC");
    expect(html).toContain("pbPoolFee");
  });

  it("plan carries every contract the popup executes against", () => {
    const out = planPrivacyBridge(enabled, { direction: "pool_to_evm", evm_chain: "ethereum_sepolia", amount_usd: "5" });
    expect(out.plan.contracts.starknet_token_messenger_minter)
      .toBe(PRIVACY_BRIDGE_SEPOLIA.cctpTokenMessengerMinter);
    expect(out.plan.contracts.starknet_message_transmitter)
      .toBe(PRIVACY_BRIDGE_SEPOLIA.cctpMessageTransmitter);
    expect(out.plan.contracts.evm_message_transmitter_v2)
      .toBe("0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275");
    expect(out.execution_mode).toBe("wallet_executed_cctp_plus_shield_unshield");
    expect(out.honest_limits.join("\n")).toContain("publicly linked");
    expect(out.plan.steps.join(" ")).toContain("never re-pay");
  });
});
