// Vitest stub for the cloudflare:workers runtime module (aliased in
// vitest.config.ts). Only the DurableObject base class is used by
// src/blind-relay-do.ts; tests inject fake ctx/env through it.
export class DurableObject<Env = unknown> {
  protected ctx: DurableObjectState;
  protected env: Env;
  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.env = env;
  }
}
