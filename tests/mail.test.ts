import { describe, expect, it } from "vitest";
import { encryptResult, sha256Hex } from "../src/crypto";
import {
  approveMailOrder,
  importMailOrder,
  parseOwnerzMail,
  rejectMailOrder,
  type MailToolRunner,
} from "../src/mail";
import type { AuthContext, Env } from "../src/types";

const auth: AuthContext = {
  accountId: "acct_1",
  apiKeyId: "key_1",
  walletAddress: "0x123",
  scopes: ["tools:run"],
  spendingCapCredits: 1000,
};

class FakeStatement {
  values: unknown[] = [];
  constructor(private db: FakeDb, private sql: string) {}
  bind(...values: unknown[]) {
    this.values = values;
    return this;
  }
  async first<T>() {
    return (this.db.first(this.sql, this.values) ?? null) as T | null;
  }
  async all<T>() {
    return { results: this.db.all(this.sql, this.values) as T[] };
  }
  async run() {
    return { meta: { changes: this.db.run(this.sql, this.values) } };
  }
}

class FakeDb {
  mailOrders: Array<Record<string, unknown>> = [];
  jobs: Array<Record<string, unknown>> = [];
  receipts: Array<Record<string, unknown>> = [];
  link: Record<string, unknown> | null = null;

  prepare(sql: string) {
    return new FakeStatement(this, sql);
  }

  first(sql: string, values: unknown[]) {
    if (sql.includes("FROM proton_links")) return this.link;
    if (sql.includes("FROM mail_orders") && sql.includes("idempotency_key = ?")) {
      return this.mailOrders.find((row) =>
        row.account_id === values[0]
        && (row.idempotency_key === values[1] || (values[2] && row.message_id_hash === values[3])));
    }
    if (sql.includes("FROM mail_orders WHERE id = ?")) {
      return this.mailOrders.find((row) => row.id === values[0] && row.account_id === values[1]);
    }
    if (sql.includes("FROM jobs") && sql.includes("idempotency_key = ?")) {
      return this.jobs.find((row) => row.account_id === values[0] && row.idempotency_key === values[1]);
    }
    if (sql.includes("FROM jobs WHERE id = ?")) {
      return this.jobs.find((row) => row.id === values[0] && row.account_id === values[1]);
    }
    if (sql.includes("FROM receipts")) {
      return this.receipts.find((row) => row.id === values[0] && row.account_id === values[1]);
    }
    throw new Error(`Unhandled fake first query: ${sql}`);
  }

  all(sql: string, values: unknown[]) {
    if (sql.includes("FROM mail_orders")) {
      return this.mailOrders.filter((row) => row.account_id === values[0]);
    }
    throw new Error(`Unhandled fake all query: ${sql}`);
  }

  run(sql: string, values: unknown[]) {
    if (sql.includes("INSERT INTO mail_orders")) {
      const [
        id, account_id, tool_id, quote_credits, input_hash, source, created_at,
        sender_hash, message_id_hash, idempotency_key, input_ciphertext, input_iv,
        attachment_metadata_json, expires_at, updated_at,
      ] = values;
      this.mailOrders.push({
        id, account_id, tool_id, quote_credits, status: "awaiting_approval", input_hash,
        source, created_at, sender_hash, message_id_hash, idempotency_key,
        input_ciphertext, input_iv, attachment_metadata_json, expires_at, updated_at,
        executed_job_id: null, error_code: null, claim_expires_at: null, attempt_count: 0,
      });
      return 1;
    }
    if (sql.includes("UPDATE mail_orders") && sql.includes("status = 'expired'")) return 0;
    if (sql.includes("UPDATE mail_orders") && sql.includes("SET status = 'delivered'")) {
      const row = this.mailOrders.find((item) => item.id === values[2] && item.account_id === values[3]);
      if (!row || row.status !== "executing") return 0;
      row.status = "delivered";
      row.executed_job_id = values[0];
      row.input_ciphertext = null;
      row.input_iv = null;
      row.claim_expires_at = null;
      return 1;
    }
    if (sql.includes("UPDATE mail_orders") && sql.includes("SET status = 'executing'")) {
      const row = this.mailOrders.find((item) => item.id === values[3] && item.account_id === values[4]);
      if (!row || row.status !== "awaiting_approval" || !row.input_ciphertext) return 0;
      row.status = "executing";
      row.claim_expires_at = values[1];
      row.attempt_count = Number(row.attempt_count) + 1;
      return 1;
    }
    if (sql.includes("UPDATE mail_orders") && sql.includes("status = 'delivered'")) {
      const row = this.mailOrders.find((item) => item.id === values[2] && item.account_id === values[3]);
      if (!row || row.status !== "executing") return 0;
      row.status = "delivered";
      row.executed_job_id = values[0];
      row.input_ciphertext = null;
      row.input_iv = null;
      row.claim_expires_at = null;
      return 1;
    }
    if (sql.includes("UPDATE mail_orders") && sql.includes("status = 'rejected'")) {
      const row = this.mailOrders.find((item) => item.id === values[2] && item.account_id === values[3]);
      if (!row || row.status !== "awaiting_approval") return 0;
      row.status = "rejected";
      row.input_ciphertext = null;
      row.input_iv = null;
      return 1;
    }
    if (sql.includes("UPDATE mail_orders") && sql.includes("status = 'awaiting_approval'")) {
      const row = this.mailOrders.find((item) => item.id === values[2] && item.account_id === values[3]);
      if (!row || row.status !== "executing") return 0;
      row.status = "awaiting_approval";
      row.error_code = values[0];
      row.claim_expires_at = null;
      return 1;
    }
    throw new Error(`Unhandled fake run query: ${sql}`);
  }
}

async function fixture() {
  const db = new FakeDb();
  const env = {
    DB: db,
    RESULT_ENCRYPTION_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
  } as unknown as Env;
  const email = "owner@example.proton.me";
  const encrypted = await encryptResult(env, { email });
  db.link = {
    email_hash: await sha256Hex(email),
    email_ciphertext: encrypted.ciphertext,
    email_iv: encrypted.iv,
    status: "linked_unverified",
  };
  return { db, env, email };
}

const orderBody = [
  "OWNERZ/1",
  "tool=redact_pii",
  "idempotency_key=mail-test-1",
  "",
  "Contact ana@example.com",
].join("\n");

describe("OWNERZ/1 parser", () => {
  it("parses strict headers and content", () => {
    expect(parseOwnerzMail(orderBody)).toMatchObject({
      toolId: "redact_pii",
      idempotencyKey: "mail-test-1",
      content: "Contact ana@example.com",
    });
  });

  it("rejects unstructured mail", () => {
    expect(() => parseOwnerzMail("Please redact this")).toThrow(/OWNERZ\/1/);
  });
});

describe("mail loop", () => {
  it("binds sender to the linked account and deduplicates imports", async () => {
    const { env, email } = await fixture();
    await expect(importMailOrder(env, auth, {
      from: "other@proton.me",
      subject: "Ownerz order: redact_pii",
      body: orderBody,
      message_id: "<msg-1>",
    })).rejects.toMatchObject({ code: "sender_account_mismatch" });

    const first = await importMailOrder(env, auth, {
      from: `Owner <${email}>`,
      subject: "Ownerz order: redact_pii",
      body: orderBody,
      message_id: "<msg-1>",
      source: "eml_import",
    });
    const duplicate = await importMailOrder(env, auth, {
      from: email,
      subject: "Ownerz order: redact_pii",
      body: orderBody,
      message_id: "<msg-1>",
      source: "eml_import",
    });
    expect(first.status).toBe("awaiting_approval");
    expect(first.charged_credits).toBe(0);
    expect(duplicate.mail_order_id).toBe(first.mail_order_id);
    expect(duplicate.duplicate).toBe(true);
  });

  it("approves exactly once, erases pending input, and drafts result plus receipt", async () => {
    const { db, env, email } = await fixture();
    const imported = await importMailOrder(env, auth, {
      from: email,
      subject: "Ownerz order: redact_pii",
      body: orderBody,
      message_id: "msg-2",
    });
    let runs = 0;
    const runner: MailToolRunner = async (_env, _auth, toolId, input, idempotencyKey) => {
      runs += 1;
      const encrypted = await encryptResult(env, { text: "Contact [EMAIL]", redactions: { email: 1 } });
      const job = {
        id: "job_1",
        account_id: auth.accountId,
        tool_id: toolId,
        quote_credits: imported.quote_credits,
        status: "delivered",
        idempotency_key: idempotencyKey,
        input_hash: imported.input_hash,
        output_hash: "output-hash",
        result_ciphertext: encrypted.ciphertext,
        result_iv: encrypted.iv,
        result_expires_at: Math.floor(Date.now() / 1000) + 3600,
        receipt_id: "rcpt_1",
      };
      db.jobs.push(job);
      db.receipts.push({
        id: "rcpt_1",
        account_id: auth.accountId,
        payload_json: JSON.stringify({ receipt_id: "rcpt_1", credits: imported.quote_credits }),
        signature: "signature",
        algorithm: "Ed25519",
      });
      expect(input).toEqual({ text: "Contact ana@example.com" });
      return { job_id: "job_1", status: "delivered", credits: imported.quote_credits };
    };

    const approved = await approveMailOrder(env, auth, String(imported.mail_order_id), runner);
    const approvedAgain = await approveMailOrder(env, auth, String(imported.mail_order_id), runner);
    expect(runs).toBe(1);
    expect(approved.status).toBe("delivered");
    expect(approvedAgain.duplicate).toBe(true);
    expect(db.mailOrders[0].input_ciphertext).toBeNull();
    expect(approved.draft.to).toBe(email);
    expect(approved.draft.body).toContain("Contact [EMAIL]");
    expect(approved.draft.body).toContain("Receipt ID: rcpt_1");
    expect(approved.draft.status).toBe("draft_not_sent");
  });

  it("rejects without execution and erases encrypted input", async () => {
    const { db, env, email } = await fixture();
    const imported = await importMailOrder(env, auth, {
      from: email,
      body: orderBody.replace("mail-test-1", "mail-test-reject"),
    });
    const rejected = await rejectMailOrder(env, auth, String(imported.mail_order_id));
    expect(rejected.status).toBe("rejected");
    expect(rejected.charged_credits).toBe(0);
    expect(db.mailOrders[0].input_ciphertext).toBeNull();
  });

  it("accepts safe text attachment metadata and rejects unsupported files", async () => {
    const { env, email } = await fixture();
    const text = "Private note for ana@example.com";
    const imported = await importMailOrder(env, auth, {
      from: email,
      body: "OWNERZ/1\ntool=redact_pii\nidempotency_key=mail-attachment\n\n",
      attachments: [{
        filename: "../notes.txt",
        content_type: "text/plain",
        size_bytes: new TextEncoder().encode(text).length,
        sha256: await sha256Hex(text),
        text,
      }],
    });
    expect(imported.attachments).toEqual([
      expect.objectContaining({ filename: "notes.txt", handling: "text_input" }),
    ]);

    await expect(importMailOrder(env, auth, {
      from: email,
      body: "OWNERZ/1\ntool=redact_pii\nidempotency_key=mail-bad-attachment\n\nHello",
      attachments: [{
        filename: "payload.exe",
        content_type: "application/octet-stream",
        size_bytes: 3,
      }],
    })).rejects.toMatchObject({ code: "unsupported_attachment" });
  });
});
