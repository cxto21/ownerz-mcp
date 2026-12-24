import { describe, expect, it } from "vitest";
import { claimTrialKey } from "../src/core";
import type { AuthContext, Env } from "../src/types";
const sqliteSpecifier="node:sqlite"; const fsSpecifier="node:fs"; const pathSpecifier="node:path";
const { DatabaseSync } = await import(sqliteSpecifier) as any;
const { readFileSync } = await import(fsSpecifier) as any;
const { join } = await import(pathSpecifier) as any;
declare const process:{cwd():string};
class Stmt{private p:any[]=[];constructor(private db:any,private sql:string){}bind(...p:any[]){this.p=p;return this}async first(){return this.db.prepare(this.sql).get(...this.p)??null}async all(){return{results:this.db.prepare(this.sql).all(...this.p)}}async run(){const r=this.db.prepare(this.sql).run(...this.p);return{meta:{changes:Number(r.changes)}}}}
class FakeD1{constructor(private db:any){}prepare(sql:string){return new Stmt(this.db,sql)}async batch(ss:Stmt[]){const out=[];for(const s of ss)out.push(await s.run());return out}}
function setup(wallet="0xabc123"){
 const db=new DatabaseSync(":memory:"); const root=process.cwd();
 for(const m of ["0001_init.sql", "0032_account_balances_by_network.sql", "0033_ledger_jobs_receipts_by_network.sql", "0035_payment_intents_by_network.sql","0003_trial_keys.sql","0023_oauth.sql","0025_api_key_kinds.sql", "0009_web_sessions.sql", "0034_credentials_by_network.sql"]) db.exec(readFileSync(join(root,"migrations",m),"utf8"));
 const ts=Math.floor(Date.now()/1000);
 db.prepare("INSERT INTO accounts VALUES (?,?,?,?,?,?)").run("acct_1",wallet,100,0,0,ts);
 const env={DB:new FakeD1(db)} as unknown as Env;
 const auth:AuthContext={accountId:"acct_1",apiKeyId:"key_1",walletAddress:wallet,scopes:["tools:run"],spendingCapCredits:10000};
 return {db,env,auth};
}
describe("wallet-gated trial",()=>{
 it("rejects unauthenticated claim",async()=>{const {env}=setup();await expect(claimTrialKey(env,null)).rejects.toMatchObject({code:"wallet_required",status:401})});
 it("rejects non-wallet trial account",async()=>{const {env,auth}=setup("trial:acct_1");await expect(claimTrialKey(env,auth)).rejects.toMatchObject({code:"wallet_required",status:403})});
 it("claims once and repeat grants no duplicate",async()=>{
  const {db,env,auth}=setup();
  const first:any=await claimTrialKey(env,auth);
  expect(first).toMatchObject({status:"trial_claimed",credits_granted:25,balance_credits:125,max_initial_grant_credits:125});
  expect(first.api_key).toMatch(/^ownerz_trial_/);
  const second:any=await claimTrialKey(env,auth);
  expect(second).toMatchObject({status:"trial_already_claimed",credits_granted:0,balance_credits:125,api_key:null});
  expect(db.prepare("SELECT COUNT(*) c FROM ledger_entries WHERE kind='trial_grant'").get().c).toBe(1);
 });
});
import { verifyTurnstile } from "../src/turnstile";
describe("turnstile gate",()=>{
 it("is disabled by default even with a secret, and only enforced when TURNSTILE_ENABLED=true",async()=>{
  await expect(verifyTurnstile({} as Env,"")).resolves.toBeUndefined();
  await expect(verifyTurnstile({TURNSTILE_SECRET_KEY:"secret"} as Env,"")).resolves.toBeUndefined();
  await expect(verifyTurnstile({TURNSTILE_ENABLED:"false",TURNSTILE_SECRET_KEY:"secret"} as Env,"")).resolves.toBeUndefined();
  await expect(verifyTurnstile({TURNSTILE_ENABLED:"true",TURNSTILE_SECRET_KEY:"secret"} as Env,"")).rejects.toMatchObject({code:"captcha_required",status:403});
 });
});
