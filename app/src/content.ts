import data from "../../content/politicians.json";
import villagers from "../../content/villagers.json";

/** What the townsfolk say when you stop them: small talk, gossip about the politicians, and Stellar facts, mixed. */
/** What townsfolk say: gossip about the politicians only (content/villagers.json). */
export const VILLAGER_LINES: string[] = [...villagers.gossip];

export type Item = { key: string; label: string; color: string; shape: "circle" | "square" | "triangle" };
export type Politician = {
  id: number;
  ministry: number;
  name: string;
  title: string;
  type: string;
  quote: string; // the core philosophy, shown on the podium
  wants: string;
  personality: string[];
  opposes: { id: number; why: string }[];
  voice: string[];
  pitches: string[]; // canned daily pitches, rotated by cycle until the generator exists
  categories: string[]; // what the prize generator will draw from
  fridayPrize: { name: string; description: string }; // the first landmark; with fridayPool, the ten a politician turns through
  fridayPool?: { name: string; description: string }[]; // the other nine, one a week in this order
  visual: string;
  runningJoke: string;
  reference?: string;
  item: Item; // placeholder prize sprite for today's pitch
};
export type Ministry = {
  index: number;
  name: string;
  short: string;
  color: string;
  ink: string;
  governs: string;
  philosophies: string[];
};
export type Town = {
  name: string;
  motto: string;
  founder: string;
  founderStory: string;
  memorial: { title: string; plaque: string[]; statue: string };
  crest: string;
  tone: string;
};

export const TOWN: Town = data.town;
export const MINISTRIES: Ministry[] = data.ministries;
export const POLITICIANS: Politician[] = data.politicians as Politician[];
export const STICKER: Item = data.sticker as Item;

export const byId = (id: number) => POLITICIANS.find((p) => p.id === id);
export const byMinistry = (m: number) => POLITICIANS.filter((p) => p.ministry === m);
export const ministryOf = (m: number) => MINISTRIES[m];

/** Today's pitch: the same one for everyone in a cycle, rotating through the canned set. */
export function pitchFor(p: Politician, cycle: number | null | undefined): string {
  const n = p.pitches.length;
  if (!n) return "";
  return p.pitches[Math.abs(cycle ?? 0) % n];
}

/**
 * A politician's landmark for a given week. Each has ten and turns through them a week at a time, so the same one
 * comes round every ten weeks. A citizen candidate has only the one drawn from their platform.
 */
export function fridayPrizeOf(p: Pick<Politician, "fridayPrize" | "fridayPool">, week: number): { name: string; description: string; index: number } {
  const all = [p.fridayPrize, ...(p.fridayPool ?? [])];
  const index = ((week % all.length) + all.length) % all.length;
  return { ...all[index], index };
}
/** Where a politician's landmark picture is kept: the first as `<id>.png`, the rest as `<id>-<n>.png`. */
export const fridayArt = (id: number, index: number) => `art/friday/${id}${index ? `-${index}` : ""}.png`;
export const fridayKey = (id: number, index: number) => `art-friday-${id}${index ? `-${index}` : ""}`;
