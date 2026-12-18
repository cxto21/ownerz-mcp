import { hash, typedData } from "starknet";
import { creditTopup, id, issueApiKey, now } from "./core";
import { randomToken } from "./crypto";
import { OwnerzError, type Env } from "./types";

export function normalizeAddress(address: string): string {
  const value = address.trim().toLowerCase();
  if (!/^0x[0-9a-f]{1,64}$/.test(value)) throw new OwnerzError("invalid_wallet", "Invalid Starknet wallet address");
  return `0x${value.slice(2).padStart(64, "0")}`;
}

export function challengeTypedData(env: Env, nonce: string, expiresAt: number) {
  return {
    types: {
      StarknetDomain: [
        { name: "name", type: "shortstring" },
        { name: "version", type: "shortstring" },
        { name: "chainId", type: "shortstring" },
        { name: "revision", type: "shortstring" },
      ],
      OwnerzChallenge: [
        { name: "purpose", type: "shortstring" },
        { name: "nonce", type: "felt" },
        { name: "expires", type: "felt" },
      ],
    },
    primaryType: "OwnerzChallenge",
    domain: { name: "Ownerz", version: "1", chainId: env.STARKNET_CHAIN_ID, revision: "1" },
    message: { purpose: "mcp_key", nonce, expires: expiresAt },
  };
}

async function rpc(env: Env, method: string, params: unknown): Promise<any> {
  const response = await fetch(env.STARKNET_RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await response.json() as any;
  if (!response.ok || body.error) {
    throw new OwnerzError("starknet_rpc_error", body.error?.message ?? "Starknet RPC request failed", 502);
  }
  return body.result;
}

export async function createChallenge(env: Env, walletAddress: string) {
  const address = normalizeAddress(walletAddress);
  const challengeId = id("chal");
  const nonce = `0x${randomToken(16).replace(/[^a-f0-9]/gi, "").slice(0, 31).padEnd(31, "0")}`;
  const expiresAt = now() + 300;
  await env.DB.prepare(
    `INSERT INTO wallet_challenges (id, wallet_address, nonce, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).bind(challengeId, address, nonce, expiresAt, now()).run();
  return {
    challenge_id: challengeId,
    wallet_address: address,
    expires_at: expiresAt,
    typed_data: challengeTypedData(env, nonce, expiresAt),
  };
}

export async function verifyChallenge(env: Env, challengeId: string, walletAddress: string, signature: string[]) {
  const address = normalizeAddress(walletAddress);
  const challenge = await env.DB.prepare("SELECT * FROM wallet_challenges WHERE id = ? AND wallet_address = ?")
    .bind(challengeId, address).first<Record<string, unknown>>();
  if (!challenge || challenge.used_at || Number(challenge.expires_at) <= now()) {
    throw new OwnerzError("challenge_expired", "Wallet challenge is missing, used, or expired", 401);
  }
  if (!Array.isArray(signature) || !signature.length || signature.some((part) => !/^0x[0-9a-f]+$/i.test(part))) {
    throw new OwnerzError("invalid_signature", "Signature must be an array of Starknet felts", 401);
  }
  const messageHash = typedData.getMessageHash(
    challengeTypedData(env, String(challenge.nonce), Number(challenge.expires_at)) as any,
    address,
  );
  const result = await rpc(env, "starknet_call", {
    request: {
      contract_address: address,
      entry_point_selector: hash.getSelectorFromName("isValidSignature"),
      calldata: [messageHash, `0x${signature.length.toString(16)}`, ...signature],
    },
    block_id: "latest",
  });
  const valid = Array.isArray(result) && result.length > 0 && BigInt(result[0]) !== 0n;
  if (!valid) throw new OwnerzError("invalid_signature", "Wallet signature verification failed", 401);
  const used = await env.DB.prepare(
    "UPDATE wallet_challenges SET used_at = ? WHERE id = ? AND used_at IS NULL",
  ).bind(now(), challengeId).run();
  if (!used.meta.changes) throw new OwnerzError("challenge_used", "Wallet challenge was already used", 409);
  return issueApiKey(env, address);
}

export async function verifyTopup(env: Env, accountId: string, walletAddress: string, intentId: string, txHash: string) {
  if (!/^0x[0-9a-f]{1,64}$/i.test(txHash)) throw new OwnerzError("invalid_tx_hash", "Invalid transaction hash");
  const intent = await env.DB.prepare("SELECT * FROM payment_intents WHERE id = ? AND account_id = ?")
    .bind(intentId, accountId).first<Record<string, unknown>>();
  if (!intent) throw new OwnerzError("intent_not_found", "Payment intent not found", 404);
  if (intent.status === "credited") return creditTopup(env, accountId, intentId, String(intent.tx_hash));
  if (Number(intent.expires_at) <= now()) throw new OwnerzError("intent_expired", "Payment intent expired", 410);
  const receipt = await rpc(env, "starknet_getTransactionReceipt", { transaction_hash: txHash });
  if (receipt.execution_status !== "SUCCEEDED") {
    throw new OwnerzError("payment_not_successful", "Transaction did not succeed", 402);
  }
  if (!["ACCEPTED_ON_L2", "ACCEPTED_ON_L1"].includes(receipt.finality_status)) {
    throw new OwnerzError("payment_not_final", "Transaction is not accepted yet", 409);
  }
  const transferSelector = hash.getSelectorFromName("Transfer").toLowerCase();
  const token = normalizeAddress(String(intent.token_address));
  const from = normalizeAddress(walletAddress);
  const to = normalizeAddress(String(intent.treasury_address));
  const expected = BigInt(Number(intent.amount_micro_usdc));
  const matched = (receipt.events ?? []).some((event: any) => {
    if (normalizeAddress(event.from_address) !== token) return false;
    if (String(event.keys?.[0] ?? "").toLowerCase() !== transferSelector) return false;
    if (normalizeAddress(event.keys?.[1] ?? "0x0") !== from) return false;
    if (normalizeAddress(event.keys?.[2] ?? "0x0") !== to) return false;
    const low = BigInt(event.data?.[0] ?? "0x0");
    const high = BigInt(event.data?.[1] ?? "0x0");
    return low + (high << 128n) === expected;
  });
  if (!matched) throw new OwnerzError("payment_not_matched", "No exact USDC transfer matched this intent", 402);
  return creditTopup(env, accountId, intentId, txHash);
}
