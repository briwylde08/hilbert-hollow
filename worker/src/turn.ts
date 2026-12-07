/**
 * One at a time.
 *
 * Everything the town sends from its operator account (a citizen's sponsored call, a stipend, a candidate's payout)
 * carries the operator's next sequence number, and the network keeps one pending transaction per account. Two sent
 * in the same few seconds read the same number, and one is refused. So whoever wants to send takes a turn here
 * first, and keeps it until the ledger has their transaction.
 *
 * The turn-keeper is a Durable Object: a single instance for the whole town, wherever a request lands. It holds a
 * queue in memory and nothing else. If the holder of a turn never comes back (its request died), the turn passes on
 * after LEASE_MS. If the object is restarted, the queue is simply empty again; a collision that slips through is
 * caught by the sender's own retry.
 */
import type { Env } from "./env";

export type Turn = <T>(job: () => Promise<T>) => Promise<T>;

/** No queue: tests, and anywhere the binding is absent. */
export const noTurn: Turn = (job) => job();

/** The town is sending as fast as it can; ask again shortly. */
export class BusyError extends Error {
  constructor() {
    super("The Town Hall is busy just now. Try again in a moment.");
  }
}

const LEASE_MS = 45_000; // longer than any one send-and-wait
const MAX_WAITING = 40; // about three minutes of ledgers; past that, say so rather than hold requests open

export function operatorTurn(env: Pick<Env, "OPERATOR_TURN">): Turn {
  const ns = env.OPERATOR_TURN;
  if (!ns) return noTurn;
  return async (job) => {
    const keeper = ns.get(ns.idFromName("operator"));
    const got = await keeper.fetch("https://turn/acquire", { method: "POST" });
    if (got.status === 429) throw new BusyError();
    if (!got.ok) throw new Error(`turn-keeper answered ${got.status}`);
    const token = await got.text();
    try {
      return await job();
    } finally {
      await keeper.fetch("https://turn/release", { method: "POST", body: token }).catch(() => {});
    }
  };
}

export class OperatorTurn {
  private tail: Promise<void> = Promise.resolve();
  private waiting = 0;
  private held = new Map<string, () => void>();

  constructor(_state?: unknown, _env?: unknown, private readonly leaseMs = LEASE_MS, private readonly maxWaiting = MAX_WAITING) {}

  async fetch(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname;
    if (path === "/acquire") {
      if (this.waiting >= this.maxWaiting) return new Response("busy", { status: 429 });
      this.waiting++;
      const before = this.tail;
      let pass!: () => void;
      this.tail = new Promise<void>((r) => (pass = r));
      await before;
      this.waiting--;
      const token = crypto.randomUUID();
      const timer = setTimeout(() => this.held.get(token)?.(), this.leaseMs);
      this.held.set(token, () => {
        clearTimeout(timer);
        this.held.delete(token);
        pass();
      });
      return new Response(token);
    }
    if (path === "/release") {
      this.held.get(await req.text())?.();
      return new Response("ok");
    }
    return new Response("not found", { status: 404 });
  }
}
