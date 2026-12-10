/**
 * Town Hall worker: the register (indexer), the notice board (API), and the
 * town's fee sponsor and stipend desk.
 */
import { type Env, config, currentCycle, cycleCloseTime } from "./env";
import { runIndexer } from "./indexer";
import { operatorTurn } from "./turn";
import { moderate, policiesForCycle, pollSprites, provenance, runPolicies, spritePng } from "./policies";
import { soundClip } from "./sounds";

let lastSpritePoll = 0; // per-isolate throttle for the background sprite poll
let lastPolicyRun = 0; // per-isolate throttle for the background policy run
let lastIndexRun = 0; // per-isolate throttle for the public index nudge
import { STICKERS, parsePlot } from "../../shared/plot";
import { roll, seen, setStar } from "./roll";
import { AuthError, isOperator, issueNonce, issueToken, requireWallet, verifyAssertion, type Assertion } from "./auth";
import { SeatError, citizenSeats, claimSeat, landmarkPng, listSeats, payoutSeats, seatsNamed, vacateSeat } from "./seats";
import { weekOf } from "./weeks";
import { citizenWeeks, closeWeeks, currentWeek, recentWeeks } from "./weeks";
import { purchases } from "./shop";
import { SHOP_BASE, boughtId } from "../../shared/shop";
import { Rpc } from "./rpc";
import { Sponsor } from "./sponsor";
import { feeBudget, feeStatus } from "./fees";
import { RequestError, listRequests, postRequest, removeRequest, secondRequest } from "./requests";

const MAX_BODY = 256 * 1024;

function corsHeaders(origin: string | null, allowed: Set<string>): HeadersInit {
  if (!origin || !allowed.has(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "content-type, x-client-version, x-client-name, authorization, x-operator",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    Vary: "Origin",
  };
}

/**
 * The tutorial videos, with byte ranges. Static assets answer a Range request with the whole file, and Safari will not play
 * a video (nor any browser seek in one) without ranges, so these few files come through here and are cut to the range asked for.
 */
async function video(env: Env, req: Request, url: URL): Promise<Response> {
  if (!env.ASSETS || (req.method !== "GET" && req.method !== "HEAD")) return new Response("not found", { status: 404 });
  const whole = await env.ASSETS.fetch(new Request(url.toString(), { method: "GET" }));
  if (!whole.ok || !(whole.headers.get("content-type") ?? "").startsWith("video/")) return new Response("not found", { status: 404 });
  const headers = new Headers({ "content-type": whole.headers.get("content-type")!, "accept-ranges": "bytes", "cache-control": "public, max-age=3600" });
  const etag = whole.headers.get("etag");
  if (etag) headers.set("etag", etag);
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "");
  if (!m || (m[1] === "" && m[2] === "")) {
    const size = whole.headers.get("content-length");
    if (size) headers.set("content-length", size);
    return new Response(req.method === "HEAD" ? null : whole.body, { status: 200, headers });
  }
  const bytes = new Uint8Array(await whole.arrayBuffer());
  const size = bytes.length;
  // "a-b", "a-" (to the end) or "-n" (the last n bytes).
  const start = m[1] === "" ? Math.max(0, size - Number(m[2])) : Number(m[1]);
  const end = m[1] === "" || m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  if (start >= size || start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
  headers.set("content-range", `bytes ${start}-${end}/${size}`);
  headers.set("content-length", String(end - start + 1));
  return new Response(req.method === "HEAD" ? null : bytes.subarray(start, end + 1), { status: 206, headers });
}

/** `wrangler dev` answers on localhost; a deployed Worker never does. */
const isLocal = (url: URL) => url.hostname === "localhost" || url.hostname === "127.0.0.1";

/** True when this caller has used up their allowance for a kind of request. Keyed by address: nothing better exists before sign-in. */
async function limited(env: Env, req: Request, bucket: string): Promise<boolean> {
  if (!env.LIMITER) return false;
  const who = req.headers.get("cf-connecting-ip") ?? "unknown";
  return !(await env.LIMITER.limit({ key: `${bucket}:${who}` })).success;
}
const TOO_MANY = "Too many requests. Wait a minute and try again.";

function json(body: unknown, status = 200, extra: HeadersInit = {}): Response {
  return new Response(JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v)), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...extra },
  });
}

// The turn-keeper for the operator account is a Durable Object; the runtime finds its class here.
export { OperatorTurn } from "./turn";

export default {
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    const cfg = config(env);
    const rpc = new Rpc(cfg.rpcUrl);
    ctx.waitUntil(
      runIndexer(cfg, rpc, env.DB, () => settleSeats(env, cfg, rpc, env.DB)).then(
        (r) => console.log(`indexed ${r.transfers} transfers, ${r.donates} donations`),
        (e) => console.error(`indexer failed: ${(e as Error).message}`)
      )
    );
    ctx.waitUntil(
      runPolicies(env, cfg, env.DB).then(
        (r) => console.log(r),
        (e) => console.error(`policies failed: ${(e as Error).message}`)
      )
    );
  },

  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const cfg = config(env);
    const origin = req.headers.get("origin");
    const cors = corsHeaders(origin, cfg.allowedOrigins);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (origin && !cfg.allowedOrigins.has(origin)) return json({ success: false, error: "Origin is not allowed" }, 403);

    const url = new URL(req.url);
    if (url.pathname.startsWith("/video/")) return video(env, req, url);
    // Deployed, the game's files and the register share one address and the register answers under /api; `wrangler dev` is also asked without the prefix.
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) url.pathname = url.pathname.slice(4) || "/";
    const rpc = new Rpc(cfg.rpcUrl);

    try {
      if (req.method === "GET") {
        switch (url.pathname) {
          case "/":
            return json({ ok: true, townHall: cfg.townHall, network: "testnet", operator: new Sponsor(cfg, rpc, env.TOWN_OPERATOR_SECRET).operator.publicKey() }, 200, cors);
          case "/health": {
            // The two things that stop the town working when they run out: the day's fee allowance and the operator's own coins.
            const sponsor = new Sponsor(cfg, rpc, env.TOWN_OPERATOR_SECRET);
            const operator = sponsor.operator.publicKey();
            const [fees, balance] = await Promise.all([feeStatus(cfg, env.DB).catch(() => null), sponsor.xlmBalance(operator).catch(() => null)]);
            const low = balance != null && balance < cfg.lowBalanceStroops;
            return json({ ok: !fees?.paused && !low, townHall: cfg.townHall, network: "testnet", operator, operatorBalance: balance?.toString() ?? null, operatorLow: low, fees }, 200, cors);
          }
          case "/cycle":
            return json(cycleInfo(cfg), 200, cors);
          case "/seats":
            return json(await listSeats(cfg, env.DB), 200, cors);
          case "/nonce":
            if (await limited(env, req, "write")) return json({ success: false, error: TOO_MANY }, 429, cors);
            return json(await issueNonce(env.DB, url.searchParams.get("wallet") ?? ""), 200, cors);
          case "/standings":
            return json(await standings(cfg, env.DB, url.searchParams.get("cycle")), 200, cors);
          case "/week":
            return json(await currentWeek(cfg, env.DB), 200, cors);
          case "/weeks":
            return json({ weeks: await recentWeeks(env.DB) }, 200, cors);
          case "/weeks-now": {
            // Close any fully closed week by hand (local dev, or the operator; the indexer cron does this every minute).
            if (!isLocal(url) && !isOperator(env, req)) return json({ success: false, error: "operator only" }, 403, cors);
            return json({ ok: true, closed: await closeWeeks(cfg, env.DB) }, 200, cors);
          }
          case "/ledger":
            return json(await ledger(env.DB, url.searchParams.get("limit")), 200, cors);
          case "/results":
            return json(await results(env.DB, url.searchParams.get("cycle")), 200, cors);
          case "/index-now": {
            // A public nudge after a gift, so the board catches up before the next cron tick. Reads only:
            // closing and counting are idempotent, and payouts are left to the cron.
            if (Date.now() - lastIndexRun < 3000) return json({ ok: true, skipped: true }, 200, cors);
            if (await limited(env, req, "index")) return json({ success: false, error: TOO_MANY }, 429, cors);
            lastIndexRun = Date.now();
            const r = await runIndexer(cfg, rpc, env.DB, isLocal(url) ? () => settleSeats(env, cfg, rpc, env.DB) : undefined);
            return json({ ok: true, ...r }, 200, cors);
          }
          case "/policies": {
            const c = url.searchParams.get("cycle");
            const out = await policiesForCycle(cfg, env.DB, c != null ? Number(c) : currentCycle(cfg));
            // A panel asked and something is still being drawn: collect in the background, at most every 20s.
            // Under wrangler dev the cron never fires, so this is what keeps prizes from waiting on a hand poll.
            if (out.policies.length === 0 && Date.now() - lastPolicyRun > 60_000) {
              // Nothing written for this epoch yet (the cron does not fire under wrangler dev): generate in the background.
              lastPolicyRun = Date.now();
              ctx.waitUntil(runPolicies(env, cfg, env.DB).catch(() => {}));
            } else if (out.policies.some((p) => !p.sprite) && Date.now() - lastSpritePoll > 20_000) {
              lastSpritePoll = Date.now();
              ctx.waitUntil(pollSprites(env, env.DB).catch(() => {}));
            }
            return json(out, 200, cors);
          }
          case "/policies-now": {
            // Run the policy step by hand (local dev, or the operator); the cron does this every minute.
            if (!isLocal(url) && !isOperator(env, req)) return json({ success: false, error: "operator only" }, 403, cors);
            return json({ ok: true, report: await runPolicies(env, cfg, env.DB) }, 200, cors);
          }
          case "/roll":
            return json(await roll(cfg, env.DB), 200, cors);
          case "/requests":
            return json(await listRequests(env.DB, url.searchParams.get("wallet")), 200, cors);
          case "/provenance": {
            const e = url.searchParams.get("epoch");
            return json({ rows: await provenance(env.DB, e != null ? Number(e) : null) }, 200, cors);
          }
          default: {
            const m = url.pathname.match(/^\/citizen\/(C[A-Z2-7]{55})$/);
            if (m) {
              // A citizen's own game asks with ?here=1 as it refreshes: that is what "last in town" is made of.
              if (url.searchParams.get("here") === "1") await seen(env.DB, m[1]);
              return json(await citizen(cfg, env.DB, m[1]), 200, cors);
            }
            const lm = url.pathname.match(/^\/seat-landmark\/(\d+)\/(\d+)\.png$/);
            if (lm) {
              const png = await landmarkPng(env.DB, Number(lm[1]), Number(lm[2]));
              if (!png) return json({ success: false, error: "still drawing" }, 404, cors);
              return new Response(png, { headers: { "content-type": "image/png", "cache-control": "public, max-age=300", ...cors } });
            }
            const rc = url.pathname.match(/^\/receipt\/([0-9a-f]{64})$/);
            if (rc) return json(await receipt(env.DB, rc[1]), 200, cors);
            const pl = url.pathname.match(/^\/plot\/(C[A-Z2-7]{55})$/);
            if (pl) return json(await getPlot(env.DB, pl[1]), 200, cors);
            const l = url.pathname.match(/^\/look\/(C[A-Z2-7]{55})$/);
            if (l) return json(await getLook(env.DB, l[1]), 200, cors);
            const sp = url.pathname.match(/^\/policy-sprite\/(\d+)\/(\d+)\.png$/);
            if (sp) {
              const png = await spritePng(env.DB, Number(sp[1]), Number(sp[2]));
              if (!png) return json({ error: "not drawn" }, 404, cors);
              // Public, immutable, no credentials: any origin may load it. (A per-origin header here gets cached
              // from an <img> request without one, and Phaser's XHR then fails on the cached copy.)
              return new Response(png, { headers: { "content-type": "image/png", "cache-control": "public, max-age=31536000, immutable", "access-control-allow-origin": "*" } });
            }
            const snd = url.pathname.match(/^\/policy-sound\/(\d+)\/(\d+)\.mp3$/);
            if (snd) {
              const mp3 = await soundClip(env.DB, Number(snd[1]), Number(snd[2]));
              if (!mp3) return json({ error: "not made" }, 404, cors);
              return new Response(mp3, { headers: { "content-type": "audio/mpeg", "cache-control": "public, max-age=31536000, immutable", "access-control-allow-origin": "*" } });
            }
            return json({ error: "not found" }, 404, cors);
          }
        }
      }

      if (req.method === "POST") {
        const raw = await req.text();
        if (raw.length > MAX_BODY) return json({ success: false, error: "body too large" }, 413, cors);
        const body = JSON.parse(raw || "{}") as Record<string, unknown>;
        const sponsor = new Sponsor(cfg, rpc, env.TOWN_OPERATOR_SECRET, operatorTurn(env), feeBudget(cfg, env.DB));
        // Everything below spends something of the town's (fees, the stipend, a model call), so it is rationed per caller.
        // (Saving a look or a plot costs the town nothing and happens often while arranging, so those are left alone.)
        const spends = ["/stipend", "/session", "/seats/claim", "/requests", "/", "/sponsor"].includes(url.pathname);
        if (spends && (await limited(env, req, "write"))) return json({ success: false, error: TOO_MANY }, 429, cors);
        if (url.pathname === "/stipend") {
          return json({ success: true, ...(await grantStipend(cfg, env.DB, sponsor, String(body.wallet ?? ""))) }, 200, cors);
        }
        if (url.pathname === "/session") {
          // Prove the wallet with a passkey assertion over a nonce; get a bearer token for the session's writes.
          const wallet = String(body.wallet ?? "");
          await verifyAssertion(cfg, rpc, env.DB, wallet, body.assertion as Assertion);
          await markVerified(env.DB, wallet);
          return json({ success: true, wallet, ...(await issueToken(env, wallet)) }, 200, cors);
        }
        if (url.pathname === "/seats/claim") {
          const wallet = String(body.wallet ?? "");
          await requireWallet(env, req, wallet);
          const seat = await claimSeat(env, cfg, env.DB, wallet, Number(body.ministry), String(body.name ?? ""), String(body.platform ?? ""), async () => (await new Rpc(cfg.rpcUrl).getLatestLedger()).sequence);
          return json({ success: true, seat }, 200, cors);
        }
        if (url.pathname === "/seats/vacate") {
          if (!isOperator(env, req)) return json({ success: false, error: "operator only" }, 403, cors);
          return json({ success: await vacateSeat(env.DB, Number(body.week), Number(body.ministry)) }, 200, cors);
        }
        if (url.pathname === "/stars") {
          const wallet = String(body.wallet ?? "");
          await requireWallet(env, req, wallet);
          return json({ success: true, ...(await setStar(env.DB, wallet, body.star, body.on)) }, 200, cors);
        }
        if (url.pathname === "/requests") {
          const wallet = String(body.wallet ?? "");
          await requireWallet(env, req, wallet);
          return json({ success: true, ...(await postRequest(env, cfg, env.DB, wallet, body.text)) }, 200, cors);
        }
        if (url.pathname === "/requests/second") {
          const wallet = String(body.wallet ?? "");
          await requireWallet(env, req, wallet);
          return json({ success: true, ...(await secondRequest(env.DB, wallet, Number(body.id), body.on !== false)) }, 200, cors);
        }
        if (url.pathname === "/requests/remove") {
          // The operator may take any request down; a citizen, their own.
          if (isOperator(env, req)) return json({ success: await removeRequest(env.DB, Number(body.id), null) }, 200, cors);
          const wallet = String(body.wallet ?? "");
          await requireWallet(env, req, wallet);
          return json({ success: await removeRequest(env.DB, Number(body.id), wallet) }, 200, cors);
        }
        if (url.pathname === "/look") {
          await requireWallet(env, req, String(body.wallet ?? ""));
          return json(await saveLook(env, env.DB, body), 200, cors);
        }
        if (url.pathname === "/plot") {
          await requireWallet(env, req, String(body.wallet ?? ""));
          return json(await savePlot(cfg, env.DB, body), 200, cors);
        }
        if (url.pathname === "/" || url.pathname === "/sponsor") {
          const out = await sponsor.sponsor(body);
          return json({ success: true, ...out }, 200, cors);
        }
        return json({ success: false, error: "not found" }, 404, cors);
      }

      return json({ success: false, error: "method not allowed" }, 405, cors);
    } catch (e) {
      const msg = (e as Error).message;
      if (e instanceof AuthError) return json({ success: false, error: msg, errorCode: "SIGN_IN" }, 401, cors);
      if (e instanceof SeatError) return json({ success: false, error: msg, errorCode: "SEAT" }, 400, cors);
      if (e instanceof RequestError) return json({ success: false, error: msg, errorCode: "REQUEST" }, 400, cors);
      console.warn(`request failed: ${msg}`);
      return json({ success: false, error: msg, errorCode: "TOWN_REFUSED" }, 400, cors);
    }
  },
};

function cycleInfo(cfg: ReturnType<typeof config>) {
  const cycle = currentCycle(cfg);
  const closesAt = cycleCloseTime(cfg, cycle);
  return {
    cycle,
    closesAt: new Date(closesAt * 1000).toISOString(),
    secondsLeft: Math.max(0, closesAt - Math.floor(Date.now() / 1000)),
    cycleLen: cfg.cycleLen,
    budget: cfg.stipendStroops.toString(),
  };
}

export async function standings(cfg: ReturnType<typeof config>, db: D1Database, cycleParam: string | null) {
  const cycle = cycleParam != null ? Number(cycleParam) : currentCycle(cfg);
  const rows = await db
    .prepare(
      `SELECT ministry, politician, SUM(CAST(amount AS INTEGER)) AS total, COUNT(DISTINCT citizen) AS backers
       FROM counted_donations WHERE cycle = ? GROUP BY ministry, politician ORDER BY ministry, total DESC, politician`
    )
    .bind(cycle)
    .all<{ ministry: number; politician: number; total: number; backers: number }>();
  const steps = await db
    .prepare(`SELECT politician, SUM(CAST(amount AS INTEGER)) AS total, COUNT(*) AS n FROM transfers WHERE kind = 'steps' AND politician < ? GROUP BY politician ORDER BY total DESC LIMIT 20`)
    .bind(SHOP_BASE) // payments at the counter for missed prizes are listed with the citizen who made them, not here
    .all<{ politician: number; total: number; n: number }>();
  const pot = await db.prepare(`SELECT SUM(CAST(amount AS INTEGER)) AS total FROM transfers`).first<{ total: number | null }>();
  // A candidate's gifts to their own seat: in the vault, tagged, and not counted. Shown, so the lesson is visible.
  const selfGifts = await db
    .prepare(
      `SELECT d.politician, SUM(CAST(d.amount AS INTEGER)) AS total, COUNT(*) AS n FROM donate_events d
       JOIN seats s ON s.politician = d.politician AND s.wallet = d.citizen AND d.cycle BETWEEN s.first_cycle AND s.last_cycle
       WHERE d.cycle = ? GROUP BY d.politician`
    )
    .bind(cycle)
    .all<{ politician: number; total: number; n: number }>();
  const ministries: Record<number, { politician: number; total: string; backers: number }[]> = {};
  for (let m = 0; m < cfg.ministries; m++) ministries[m] = [];
  for (const r of rows.results) ministries[r.ministry]?.push({ politician: r.politician, total: String(r.total), backers: r.backers });
  return {
    ...cycleInfo(cfg),
    cycle,
    ministries,
    steps: steps.results.map((s) => ({ politician: s.politician, total: String(s.total), payments: s.n })),
    selfGifts: selfGifts.results.map((g) => ({ politician: g.politician, total: String(g.total), payments: g.n })),
    potSeenByIndexer: String(pot?.total ?? 0),
  };
}

async function results(db: D1Database, cycleParam: string | null) {
  const stmt = cycleParam != null
    ? db.prepare("SELECT cycle, ministry, politician, total, closed_at FROM results WHERE cycle = ? ORDER BY ministry").bind(Number(cycleParam))
    : db.prepare("SELECT cycle, ministry, politician, total, closed_at FROM results ORDER BY cycle DESC, ministry LIMIT 60");
  const rows = await stmt.all<{ cycle: number; ministry: number; politician: number | null; total: string; closed_at: string }>();
  return { results: rows.results };
}

export async function citizen(cfg: ReturnType<typeof config>, db: D1Database, wallet: string) {
  const donations = await db
    .prepare(
      `SELECT d.cycle, d.ministry, d.politician, SUM(CAST(d.amount AS INTEGER)) AS total,
              r.politician AS winner
       FROM donate_events d LEFT JOIN results r ON r.cycle = d.cycle AND r.ministry = d.ministry
       WHERE d.citizen = ? GROUP BY d.cycle, d.ministry, d.politician ORDER BY d.cycle DESC, d.ministry`
    )
    .bind(wallet)
    .all<{ cycle: number; ministry: number; politician: number; total: number; winner: number | null }>();
  const now = currentCycle(cfg);
  const office = await citizenSeats(cfg, db, wallet);
  const ownSeat = (cycle: number, politician: number) => office.seats.some((s) => s.politician === politician && cycle >= s.week * cfg.weekEvery && cycle < (s.week + 1) * cfg.weekEvery);
  const items = donations.results.map((d) => ({
    cycle: d.cycle,
    ministry: d.ministry,
    politician: d.politician,
    total: String(d.total),
    status: ownSeat(d.cycle, d.politician) ? "self" : d.cycle >= now ? "open" : d.winner == null ? "pending" : d.winner === d.politician ? "won" : "lost",
  }));
  const weeks = await citizenWeeks(cfg, db, wallet);
  const bought = await purchases(cfg, db, wallet);
  // Every citizen candidate this record names, so the game can draw their prizes however old the seat is.
  const named = await seatsNamed(cfg, db, [...items, ...bought, ...weeks.map((w) => ({ politician: w.champion, week: w.week }))]);
  return { wallet, cycle: now, donations: items, weeks, purchases: bought, named, ...office };
}

/* ---------- the registrar: a citizen's name and look ---------- */

type Look = { species: string; base: number; skin: string; hair: string; top: string; bottom: string; backdrop?: string };
const HEX = /^#[0-9a-f]{6}$/;
/** The kinds of citizen the app can draw (app/src/look.ts). Looks saved before kinds existed are people. */
const SPECIES = ["human", "bird", "turtle", "unicorn"];

function parseLook(v: unknown): Look | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const species = o.species === undefined ? "human" : String(o.species);
  if (!SPECIES.includes(species)) return null;
  const base = Number(o.base);
  if (!Number.isInteger(base) || base < 0 || base > 31) return null;
  const col = (k: string) => (typeof o[k] === "string" && HEX.test(o[k] as string) ? (o[k] as string) : null);
  const skin = col("skin"), hair = col("hair"), top = col("top"), bottom = col("bottom");
  if (!skin || !hair || !top || !bottom) return null;
  const backdrop = col("backdrop");
  return backdrop ? { species, base, skin, hair, top, bottom, backdrop } : { species, base, skin, hair, top, bottom };
}

async function getLook(db: D1Database, wallet: string) {
  const row = await db.prepare("SELECT name, look FROM citizens WHERE wallet = ?").bind(wallet).first<{ name: string | null; look: string | null }>();
  return { wallet, name: row?.name ?? null, look: row?.look ? (JSON.parse(row.look) as Look) : null };
}

/**
 * Save a citizen's look. Not yet signed by the passkey (the kit signs
 * transactions, not messages), so for the slice anyone who knows a wallet
 * address could restyle it. Fine for a playtest; fix before public.
 */
/** What the register holds for one transaction: the token's transfer events and the Town Hall's own receipts. */
/** Pay every closed week's candidates that are still owed. Safe to repeat. */
/** Record that this wallet's passkey has signed in (the first time only). */
export async function markVerified(db: D1Database, wallet: string) {
  const now = new Date().toISOString();
  await db
    .prepare("INSERT INTO citizens (wallet, first_seen, verified_at) VALUES (?, ?, ?) ON CONFLICT(wallet) DO UPDATE SET verified_at = COALESCE(citizens.verified_at, excluded.verified_at)")
    .bind(wallet, now, now)
    .run();
}

/**
 * The stipend desk: one top-up per wallet per cycle, and no more than a set number of wallets per cycle.
 * The wallet's turn is taken in the register before any coins move, so two requests at once cannot both be paid;
 * if the payment then fails, the turn is handed back.
 */
export async function grantStipend(
  cfg: ReturnType<typeof config>,
  db: D1Database,
  desk: Pick<Sponsor, "stipend" | "xlmBalance">,
  wallet: string
): Promise<{ sent: string; balance: string; hash?: string; already?: boolean }> {
  if (!/^C[A-Z2-7]{55}$/.test(wallet)) throw new Error("wallet must be a C… address");
  // Only a wallet whose passkey has signed in at least once: naming an address is not enough to be paid.
  const known = await db.prepare("SELECT verified_at AS v FROM citizens WHERE wallet = ?").bind(wallet).first<{ v: string | null }>();
  if (!known?.v) throw new AuthError("sign in with your passkey first");
  const cycle = currentCycle(cfg);
  const already = async () => ({ sent: "0", balance: (await desk.xlmBalance(wallet)).toString(), already: true });
  const prev = await db.prepare("SELECT last_stipend_cycle AS c FROM citizens WHERE wallet = ?").bind(wallet).first<{ c: number | null }>();
  if (prev?.c != null && prev.c >= cycle) return already();
  const served = await db.prepare("SELECT COUNT(*) AS n FROM citizens WHERE last_stipend_cycle = ?").bind(cycle).first<{ n: number }>();
  if ((served?.n ?? 0) >= cfg.stipendMaxPerCycle) throw new Error("The stipend desk has closed for today. It opens again when the next day begins.");
  const turn = await db
    .prepare(
      `INSERT INTO citizens (wallet, first_seen, last_stipend_cycle) VALUES (?, ?, ?)
       ON CONFLICT(wallet) DO UPDATE SET last_stipend_cycle = excluded.last_stipend_cycle
       WHERE citizens.last_stipend_cycle IS NULL OR citizens.last_stipend_cycle < excluded.last_stipend_cycle`
    )
    .bind(wallet, new Date().toISOString(), cycle)
    .run();
  if (turn.meta.changes !== 1) return already();
  try {
    return await desk.stipend(wallet);
  } catch (e) {
    await db.prepare("UPDATE citizens SET last_stipend_cycle = ? WHERE wallet = ? AND last_stipend_cycle = ?").bind(prev?.c ?? null, wallet, cycle).run();
    throw e;
  }
}

/** Pay the candidates of every week whose result has been written. A week still being read is left for a later run. */
async function settleSeats(env: Env, cfg: ReturnType<typeof config>, rpc: Rpc, db: D1Database) {
  const nowWeek = weekOf(cfg, currentCycle(cfg));
  const owed = await db.prepare("SELECT DISTINCT week FROM seats WHERE (payout_hash IS NULL OR payout_hash LIKE 'pending:%') AND week < ? AND week IN (SELECT week FROM weeks)").bind(nowWeek).all<{ week: number }>();
  for (const w of owed.results) {
    const r = await payoutSeats(env, cfg, rpc, db, w.week);
    if (r.errors.length) console.error(`payouts week ${w.week}: ${r.errors.join("; ")}`);
  }
}

/**
 * The Office of Receipts: the most recent payments into the Town Hall, exactly as the indexer filed them.
 * `kind` is the indexer's own classification: 'donate' (a transfer with the Town Hall's receipt in the same
 * transaction), 'steps' (paid straight to a W address, no receipt), 'plain' (no number at all). Read-only.
 */
async function ledger(db: D1Database, limitParam: string | null) {
  const limit = Math.max(1, Math.min(100, Number(limitParam) || 40));
  const rows = await db
    .prepare("SELECT tx_hash, ledger, ledger_closed_at, sender, politician, amount, kind, cycle, ministry FROM transfers ORDER BY ledger DESC, id DESC LIMIT ?")
    .bind(limit)
    .all<{ tx_hash: string; ledger: number; ledger_closed_at: string; sender: string; politician: number | null; amount: string; kind: string; cycle: number | null; ministry: number | null }>();
  return { entries: rows.results };
}

async function receipt(db: D1Database, hash: string) {
  const transfers = await db
    .prepare("SELECT sender, politician, amount, kind, ledger, ledger_closed_at FROM transfers WHERE tx_hash = ? ORDER BY id")
    .bind(hash)
    .all<{ sender: string; politician: number | null; amount: string; kind: string; ledger: number; ledger_closed_at: string }>();
  const donates = await db
    .prepare("SELECT cycle, citizen, politician, ministry, amount, ledger FROM donate_events WHERE tx_hash = ? ORDER BY id")
    .bind(hash)
    .all<{ cycle: number; citizen: string; politician: number; ministry: number; amount: string; ledger: number }>();
  return { hash, transfers: transfers.results, donates: donates.results };
}

async function getPlot(db: D1Database, wallet: string) {
  const row = await db.prepare("SELECT plot FROM citizens WHERE wallet = ?").bind(wallet).first<{ plot: string | null }>();
  let plot = null;
  if (row?.plot) {
    const parsed = parsePlot(JSON.parse(row.plot), null);
    if (parsed.ok) plot = parsed.plot;
  }
  return { wallet, plot };
}

/**
 * Save a citizen's plot record. Cosmetic only, but checked: every drop it
 * names must be one the register grants this wallet, no cell may be reserved
 * or used twice, and the styles must be real. Unsigned for now, like /look.
 */
export async function savePlot(cfg: ReturnType<typeof config>, db: D1Database, body: Record<string, unknown>) {
  const wallet = String(body.wallet ?? "");
  if (!/^C[A-Z2-7]{55}$/.test(wallet)) throw new Error("that is not a wallet address");
  const record = await citizen(cfg, db, wallet);
  // Everything the register grants: the day's object (and its ground piece on a win), a prize bought the day after, the week's landmark or ribbon.
  const owned = new Set<string>();
  // Every "I Donated" sticker is one pile on the plot. (A day's own sticker id is still granted below, so a record
  // saved before the pile is still accepted.)
  if (record.donations.some((d) => d.status === "lost")) owned.add(STICKERS);
  for (const d of record.donations) {
    if (d.status !== "won" && d.status !== "lost") continue;
    const id = `${d.cycle}:${d.ministry}:${d.politician}:${d.status}`;
    owned.add(id);
    if (d.status === "won") owned.add(`${id}:ground`);
  }
  for (const b of record.purchases) owned.add(boughtId(b.cycle, b.ministry, b.politician));
  for (const w of record.weeks) {
    if (w.status === "won") owned.add(`week:${w.week}:${w.champion}:friday`);
    if (w.status === "lost") owned.add(`week:${w.week}:${w.champion}:ribbon`);
  }
  for (const s of record.seats) {
    if (!s.wins) continue;
    owned.add(`seat:${s.week}:${s.politician}:statue`);
    owned.add(`seat:${s.week}:${s.politician}:plaque`);
  }
  const parsed = parsePlot(body.plot, owned);
  if (!parsed.ok) throw new Error(parsed.error);
  if (parsed.plot.grand || parsed.plot.regalia) {
    const office = await citizenSeats(cfg, db, wallet);
    if (!office.everWon) throw new Error("the grand house and the regalia are for citizens who have won a day in office");
  }
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO citizens (wallet, first_seen, plot, plot_updated) VALUES (?, ?, ?, ?)
       ON CONFLICT(wallet) DO UPDATE SET plot = excluded.plot, plot_updated = excluded.plot_updated`
    )
    .bind(wallet, now, JSON.stringify(parsed.plot), now)
    .run();
  return { success: true, wallet, plot: parsed.plot };
}

export async function saveLook(env: Env, db: D1Database, body: Record<string, unknown>, check: typeof moderate = moderate) {
  const wallet = String(body.wallet ?? "");
  if (!/^C[A-Z2-7]{55}$/.test(wallet)) throw new Error("that is not a wallet address");
  const look = parseLook(body.look);
  if (!look) throw new Error("that look does not parse");
  const name = String(body.name ?? "").trim().slice(0, 24);
  if (/[<>]/.test(name)) throw new Error("a name cannot contain < or >");
  // The name goes on the public roll, so a new one gets the same check as a candidate's name.
  if (name) {
    const had = await db.prepare("SELECT name FROM citizens WHERE wallet = ?").bind(wallet).first<{ name: string | null }>();
    if (had?.name !== name) {
      const verdict = await check(env, "name", name);
      if (!verdict.ok) throw new Error(verdict.reason || "Edmund will not write that name in the register. Try another.");
    }
  }
  await db
    .prepare(
      `INSERT INTO citizens (wallet, first_seen, name, look, look_updated) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(wallet) DO UPDATE SET name = excluded.name, look = excluded.look, look_updated = excluded.look_updated`
    )
    .bind(wallet, new Date().toISOString(), name || null, JSON.stringify(look), new Date().toISOString())
    .run();
  return { success: true, wallet, name: name || null, look };
}
