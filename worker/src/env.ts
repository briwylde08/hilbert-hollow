export interface Env {
  DB: D1Database;
  RPC_URL: string;
  NETWORK_PASSPHRASE: string;
  TOWN_HALL: string;
  NATIVE_SAC: string;
  ALLOWED_ORIGINS: string;
  STIPEND_STROOPS: string;
  MAX_FEE_STROOPS: string;
  MINISTRY_SIZE: string;
  MINISTRIES: string;
  /** Unix seconds of cycle 0 and cycle length in seconds; must match the contract's config. */
  CYCLE_START: string;
  CYCLE_LEN: string;
  /** Secret: the operator's S… key. Set with `wrangler secret put` or `.dev.vars`. */
  TOWN_OPERATOR_SECRET: string;
  /** Secret: the password for operator-only routes (the `x-operator` header). Controls nothing on the chain. Unset, those routes are closed. */
  OPERATOR_API_TOKEN?: string;
  /** Secret (at least 32 characters): keys the sign-in tokens. Required: without it nobody can sign in. */
  SESSION_SECRET?: string;
  /** Policies: a new item per politician every POLICY_EVERY cycles (1 in production; higher on a 10-minute testnet cycle). */
  POLICY_EVERY?: string;
  /** The Friday general election: a week is WEEK_EVERY cycles (7 in production; 12 = two hours on the 10-minute testnet). */
  WEEK_EVERY?: string;
  POLICY_MODEL?: string;
  /** Secret: Anthropic key for direct calls; or AI_GATEWAY_URL (+ AI_GATEWAY_TOKEN secret) for the Cloudflare AI Gateway's Anthropic endpoint. */
  ANTHROPIC_API_KEY?: string;
  AI_GATEWAY_URL?: string;
  AI_GATEWAY_TOKEN?: string;
  /** Secret: PixelLab API token (the same one the MCP uses). */
  PIXELLAB_API_KEY?: string;
  /** ElevenLabs key for item sounds (worker/src/sounds.ts). Without it no clips are made. */
  ELEVENLABS_API_KEY?: string;
  /** Most item sounds made in one UTC day. Default 8. */
  SOUND_MAX_PER_DAY?: string;
  /** How many wallets the stipend desk will top up in one cycle before it closes for the cycle (default 500). */
  STIPEND_MAX_PER_CYCLE?: string;
  /** The smart-wallet build the town will pay to deploy (hex wasm hash; the game's KIT.accountWasmHash). */
  ACCOUNT_WASM_HASH?: string;
  /** The most the town pays in fees for citizens' transactions in one day, in stroops (default 50 XLM). */
  FEE_BUDGET_STROOPS?: string;
  /** Below this operator balance, /health reports the town as low on coins (default 1,000 XLM). */
  LOW_BALANCE_STROOPS?: string;
  /** Rate limiting binding (wrangler.jsonc `ratelimits`); absent in tests, where nothing is limited. */
  LIMITER?: { limit(o: { key: string }): Promise<{ success: boolean }> };
  /** The turn-keeper for the operator account (wrangler.jsonc `durable_objects`); absent in tests, where nothing queues. */
  OPERATOR_TURN?: DurableObjectNamespace;
  /** The game's built files (static assets). */
  ASSETS?: { fetch(req: Request | string): Promise<Response> };
}

export type Config = {
  rpcUrl: string;
  passphrase: string;
  townHall: string;
  nativeSac: string;
  allowedOrigins: Set<string>;
  stipendStroops: bigint;
  maxFeeStroops: bigint;
  ministrySize: number;
  ministries: number;
  cycleStart: number;
  cycleLen: number;
  policyEvery: number;
  weekEvery: number;
  stipendMaxPerCycle: number;
  accountWasmHash: string;
  feeBudgetStroops: bigint;
  lowBalanceStroops: bigint;
};

export function config(env: Env): Config {
  return {
    rpcUrl: env.RPC_URL,
    passphrase: env.NETWORK_PASSPHRASE,
    townHall: env.TOWN_HALL,
    nativeSac: env.NATIVE_SAC,
    allowedOrigins: new Set(env.ALLOWED_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean)),
    stipendStroops: BigInt(env.STIPEND_STROOPS),
    maxFeeStroops: BigInt(env.MAX_FEE_STROOPS),
    ministrySize: Number(env.MINISTRY_SIZE),
    ministries: Number(env.MINISTRIES),
    cycleStart: Number(env.CYCLE_START),
    cycleLen: Number(env.CYCLE_LEN),
    policyEvery: Math.max(1, Number(env.POLICY_EVERY ?? "1") || 1),
    weekEvery: Math.max(1, Number(env.WEEK_EVERY ?? "7") || 7),
    stipendMaxPerCycle: Math.max(1, Number(env.STIPEND_MAX_PER_CYCLE ?? "500") || 500),
    accountWasmHash: (env.ACCOUNT_WASM_HASH ?? "").toLowerCase(),
    feeBudgetStroops: BigInt(env.FEE_BUDGET_STROOPS ?? "500000000"),
    lowBalanceStroops: BigInt(env.LOW_BALANCE_STROOPS ?? "10000000000"),
  };
}

/** Which policy epoch a cycle belongs to. */
export function epochOf(cfg: Config, cycle: number): number {
  return Math.floor(cycle / cfg.policyEvery);
}

export function currentCycle(cfg: Config, nowSeconds = Math.floor(Date.now() / 1000)): number {
  if (nowSeconds < cfg.cycleStart || cfg.cycleLen <= 0) return 0;
  return Math.floor((nowSeconds - cfg.cycleStart) / cfg.cycleLen);
}

export function cycleCloseTime(cfg: Config, cycle: number): number {
  return cfg.cycleStart + (cycle + 1) * cfg.cycleLen;
}

export function ministryOf(cfg: Config, politician: number): number | null {
  if (politician <= 0) return null;
  const m = Math.floor(politician / cfg.ministrySize);
  return m < cfg.ministries ? m : null;
}
