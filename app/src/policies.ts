/**
 * Today's policies: the item each politician is promising and their pitch,
 * written by the model and drawn by PixelLab on the Worker. Cached per cycle.
 * When a policy is missing (no model configured, a failed night, an old
 * cycle from before the generator), callers fall back to the politician's
 * standing item from content/politicians.json.
 */
import { BASE, api, type Policy } from "./api";
import { byId, pitchFor, type Item, type Politician } from "./content";
import { isItemSound, type ItemSound } from "../../shared/sounds";

const cache = new Map<number, Promise<Map<number, Policy>>>();

/** All policies for a cycle, keyed by politician. Fetched once per cycle. */
export function policiesFor(cycle: number): Promise<Map<number, Policy>> {
  let p = cache.get(cycle);
  if (!p) {
    p = api
      .policies(cycle)
      .then((r) => {
        const m = new Map(r.policies.map((x) => [x.politician, x]));
        // Keep only a complete answer. An empty epoch or a prize still being drawn is asked for again next time,
        // so a panel opened while the Worker was generating does not remember "nothing" for the session.
        if (m.size === 0 || [...m.values()].some((x) => !x.sprite)) cache.delete(cycle);
        return m;
      })
      .catch(() => {
        cache.delete(cycle); // try again next time
        return new Map<number, Policy>();
      });
    cache.set(cycle, p);
  }
  return p;
}

/** Forget a cycle so the next read sees sprites that finished drawing. */
export function forgetPolicies(cycle: number) {
  cache.delete(cycle);
}

let lastMiss = 0;

export type Promise_ = { item: Item; pitch: string; sprite: string | null; generated: boolean; sound?: ItemSound | null; soundClip?: string | null };

/** What a politician is promising in a cycle: the generated policy, or the standing item. */
export async function promiseOf(p: Politician, cycle: number): Promise<Promise_> {
  let policy = (await policiesFor(cycle)).get(p.id);
  // Someone the remembered answer has never heard of: a citizen who took a lectern after it was fetched. Ask again (at most every few seconds).
  if (!policy && Date.now() - lastMiss > 4000) {
    lastMiss = Date.now();
    forgetPolicies(cycle);
    policy = (await policiesFor(cycle)).get(p.id);
  }
  if (policy?.item) {
    return {
      item: { key: policy.item.key, label: policy.item.label, color: p.item.color, shape: p.item.shape },
      pitch: policy.pitch ?? pitchFor(p, cycle),
      sprite: policy.sprite ? `${BASE}${policy.sprite}` : null,
      generated: true,
      sound: isItemSound(policy.sound) ? policy.sound : null,
      soundClip: policy.soundClip ? `${BASE}${policy.soundClip}` : null,
    };
  }
  return { item: p.item, pitch: pitchFor(p, cycle), sprite: null, generated: false };
}

export async function promiseOfId(id: number, cycle: number): Promise<Promise_ | null> {
  const p = byId(id);
  return p ? promiseOf(p, cycle) : null;
}
