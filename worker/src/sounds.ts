/**
 * An item's own sound. When the writer says an item makes a noise, it also describes that noise in plain words
 * (policies.sound_prompt). This turns each description into a short clip with ElevenLabs Sound Effects, once, and
 * keeps the MP3 beside the item's picture. It runs in the cron after the day's items are written.
 *
 * Unattended spending is bounded three ways: a few clips per run, a daily ceiling (SOUND_MAX_PER_DAY), and three
 * tries per item. With no ELEVENLABS_API_KEY nothing is made and items fall back to the standing clips
 * (shared/sounds.ts), or stay silent.
 */
import type { Env } from "./env";

const ENDPOINT = "https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_64";
export const SOUND_SECONDS = 2;
const PER_RUN = 2;
const MAX_TRIES = 3;

export const soundCeiling = (env: Env): number => {
  const n = Number(env.SOUND_MAX_PER_DAY ?? "8");
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 8;
};

/** One clip from ElevenLabs: the bytes of a short MP3. */
export async function generateSound(env: Env, prompt: string, send: typeof fetch = fetch): Promise<Uint8Array> {
  const res = await send(ENDPOINT, {
    method: "POST",
    headers: { "xi-api-key": env.ELEVENLABS_API_KEY ?? "", "content-type": "application/json" },
    body: JSON.stringify({ text: `${prompt}, short, no music, no voices`, duration_seconds: SOUND_SECONDS, prompt_influence: 0.4, model_id: "eleven_text_to_sound_v2" }),
  });
  if (!res.ok) {
    // Say why: the generator's own words (never the key), cut short for the log.
    const why = (await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 300);
    throw new Error(`sound generator answered ${res.status}${why ? `: ${why}` : ""}`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length < 500 || bytes.length > 400_000) throw new Error(`sound generator sent ${bytes.length} bytes`);
  return bytes;
}

/** Make the clips that are waiting, newest items first, within the day's ceiling. Answers how many were made. */
export async function makeSounds(env: Env, db: D1Database, make: (prompt: string) => Promise<Uint8Array> = (p) => generateSound(env, p)): Promise<number> {
  if (!env.ELEVENLABS_API_KEY) return 0;
  const today = new Date().toISOString().slice(0, 10);
  const made = await db.prepare("SELECT COUNT(*) AS n FROM policies WHERE sound_made >= ?").bind(today).first<{ n: number }>();
  let room = Math.min(PER_RUN, soundCeiling(env) - (made?.n ?? 0));
  if (room <= 0) return 0;
  const waiting = await db
    .prepare("SELECT epoch, politician, sound_prompt FROM policies WHERE sound_prompt IS NOT NULL AND sound_prompt != '' AND sound_clip IS NULL AND sound_tries < ? ORDER BY epoch DESC, politician LIMIT ?")
    .bind(MAX_TRIES, room)
    .all<{ epoch: number; politician: number; sound_prompt: string }>();
  let n = 0;
  for (const r of waiting.results) {
    // Counted before the call: a crash mid-request still uses up a try.
    await db.prepare("UPDATE policies SET sound_tries = sound_tries + 1 WHERE epoch = ? AND politician = ?").bind(r.epoch, r.politician).run();
    try {
      const clip = await make(r.sound_prompt);
      await db.prepare("UPDATE policies SET sound_clip = ?, sound_made = ? WHERE epoch = ? AND politician = ?").bind(clip, new Date().toISOString(), r.epoch, r.politician).run();
      n++;
    } catch (e) {
      console.warn(`sound for ${r.epoch}/${r.politician} failed: ${(e as Error).message}`);
    }
    if (--room <= 0) break;
  }
  return n;
}

export async function soundClip(db: D1Database, epoch: number, politician: number): Promise<Uint8Array | null> {
  const r = await db.prepare("SELECT sound_clip FROM policies WHERE epoch = ? AND politician = ?").bind(epoch, politician).first<{ sound_clip: ArrayBuffer | number[] | null }>();
  if (!r?.sound_clip) return null;
  return Array.isArray(r.sound_clip) ? new Uint8Array(r.sound_clip) : new Uint8Array(r.sound_clip);
}
