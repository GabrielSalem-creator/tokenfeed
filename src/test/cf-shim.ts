// Minimal stand-in for the Cloudflare runtime so the real Ledger (db-worker) runs under Node.
export class DurableObject {
  ctx: unknown; env: unknown;
  constructor(ctx: unknown, env: unknown) { this.ctx = ctx; this.env = env; }
}
