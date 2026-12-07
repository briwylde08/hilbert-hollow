/**
 * Sound: two ambience loops, footsteps by surface, and a handful of one-shots.
 * Files are ElevenLabs Sound Effects v2 renders in public/audio (provenance in
 * docs/ART-PROVENANCE.md). Nothing plays before the first click, because the
 * browser keeps the audio context locked until then and Phaser respects that.
 * Mute and volume persist per device in localStorage.
 */
import Phaser from "phaser";

export const SOUNDS = {
  "amb-square": "audio/ambience-winter-square.mp3",
  "amb-office": "audio/ambience-office.mp3",
  "step-snow": "audio/step-snow.mp3",
  "step-cobble": "audio/step-cobble.mp3",
  "step-wood": "audio/step-wood.mp3",
  door: "audio/door.mp3",
  chime: "audio/chime-item.mp3",
  paper: "audio/paper-sticker.mp3",
  coin: "audio/coin-give.mp3",
  tick: "audio/ui-tick.mp3",
  "music-town": "audio/music-town.mp3",
  "music-office": "audio/music-office.mp3",
  // What a daily item does when tried (shared/sounds.ts): one short clip each.
  "item-rev": "audio/item-rev.mp3",
  "item-horn": "audio/item-horn.mp3",
  "item-hum": "audio/item-hum.mp3",
  "item-bubble": "audio/item-bubble.mp3",
  "item-splash": "audio/item-splash.mp3",
  "item-buzz": "audio/item-buzz.mp3",
  "item-cluck": "audio/item-cluck.mp3",
  "item-creak": "audio/item-creak.mp3",
  "item-chime": "audio/item-chime.mp3",
  "item-whirr": "audio/item-whirr.mp3",
  "item-squeak": "audio/item-squeak.mp3",
  "item-twinkle": "audio/item-twinkle.mp3",
} as const;
export type SoundKey = keyof typeof SOUNDS;

const SETTINGS_KEY = "townhall:audio";
type Settings = { muted: boolean; volume: number };

function loadSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}");
    return { muted: !!s.muted, volume: typeof s.volume === "number" ? s.volume : 0.8 };
  } catch {
    return { muted: false, volume: 0.8 };
  }
}

let manager: Phaser.Sound.BaseSoundManager | null = null;
let settings = loadSettings();
type Channel = { sound: Phaser.Sound.BaseSound | null; key: SoundKey | null };
const channels: Record<"ambience" | "music", Channel> = { ambience: { sound: null, key: null }, music: { sound: null, key: null } };

/** Call once from main with the game; applies the saved mute/volume. */
export function attachAudio(game: Phaser.Game) {
  const apply = () => {
    manager = game.sound;
    manager.mute = settings.muted;
    manager.volume = settings.volume;
  };
  // The sound manager is built during boot; settings applied earlier are overwritten.
  if (game.isBooted) apply();
  else game.events.once(Phaser.Core.Events.READY, apply);
}

export const audioSettings = () => settings;

export function setMuted(muted: boolean) {
  settings = { ...settings, muted };
  if (manager) manager.mute = muted;
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

/** Turn the game's own sound right down while something else is speaking (a tutorial video), and back up after. */
let ducked = false;
export function duckAudio(on: boolean) {
  ducked = on;
  if (manager) manager.volume = settings.volume * (on ? 0.1 : 1);
}

export function setVolume(volume: number) {
  settings = { ...settings, volume: Math.max(0, Math.min(1, volume)) };
  if (manager) manager.volume = settings.volume * (ducked ? 0.1 : 1);
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export function preloadAudio(scene: Phaser.Scene) {
  for (const [key, path] of Object.entries(SOUNDS)) if (!scene.cache.audio.exists(key)) scene.load.audio(key, path);
}

/** Run `fn` now if sound is unlocked, else the moment the first click unlocks it (unless the scene has gone). */
function whenUnlocked(scene: Phaser.Scene, fn: () => void) {
  if (!scene.sound.locked) return fn();
  const once = () => {
    if (scene.scene.isActive()) fn();
  };
  scene.sound.once(Phaser.Sound.Events.UNLOCKED, once);
  scene.events.once("shutdown", () => scene.sound.off(Phaser.Sound.Events.UNLOCKED, once));
}

/** One-shot. A little random pitch and level so repeats do not sound stamped. */
export function sfx(scene: Phaser.Scene, key: SoundKey, volume = 0.6) {
  if (!scene.cache.audio.exists(key) || scene.sound.locked) return;
  scene.sound.play(key, { volume: volume * (0.9 + Math.random() * 0.2), detune: Math.round((Math.random() - 0.5) * 200) });
}

/**
 * Play a clip fetched at run time (an item's own sound), loading it the first time. Answers false when it could not
 * be started, so the caller can fall back to a standing clip.
 */
export function playClip(scene: Phaser.Scene, key: string, url: string, volume = 0.6): boolean {
  if (scene.sound.locked) return false;
  if (scene.cache.audio.exists(key)) {
    scene.sound.play(key, { volume });
    return true;
  }
  if (loading.has(key)) return true; // on its way: it plays when it lands
  loading.add(key);
  scene.load.audio(key, url);
  scene.load.once(`filecomplete-audio-${key}`, () => { loading.delete(key); if (scene.scene.isActive()) scene.sound.play(key, { volume }); });
  scene.load.once(Phaser.Loader.Events.FILE_LOAD_ERROR, (file: Phaser.Loader.File) => { if (file.key === key) loading.delete(key); });
  scene.load.start();
  return true;
}
const loading = new Set<string>();

/** One-shot from the HTML overlay, which has no scene; uses whichever scene is running. */
export function uiSound(key: SoundKey, volume = 0.5) {
  if (!manager || manager.locked) return;
  const scene = manager.game.scene.getScenes(true)[0];
  if (scene) sfx(scene, key, volume);
}

/** Switch a looping channel (ambience or music); fades the old loop out and the new one in. Harmless with the current key. */
function setLoop(channel: "ambience" | "music", scene: Phaser.Scene, key: SoundKey | null, volume: number) {
  const ch = channels[channel];
  if (key === ch.key) return;
  const old = ch.sound;
  ch.sound = null;
  ch.key = key;
  if (old) scene.tweens.add({ targets: old, volume: 0, duration: 600, onComplete: () => old.stop() });
  if (!key || !scene.cache.audio.exists(key)) return;
  whenUnlocked(scene, () => {
    if (ch.key !== key) return; // moved on while locked
    const s = scene.sound.add(key, { loop: true, volume: 0 });
    s.play();
    scene.tweens.add({ targets: s, volume, duration: 1200 });
    ch.sound = s;
  });
}

export const setAmbience = (scene: Phaser.Scene, key: SoundKey | null, volume = 0.55) => setLoop("ambience", scene, key, volume);
/** Music sits well under everything else: it plays behind the tutorial's pages and the town's own sounds. */
const MUSIC_LEVEL = 0.5;
export const setMusic = (scene: Phaser.Scene, key: SoundKey | null, volume = 0.45) => setLoop("music", scene, key, volume * MUSIC_LEVEL);

/** Footsteps while a physics sprite moves, on whatever surface `surface` says it is on. */
export class Footsteps {
  private acc = 0;
  constructor(private scene: Phaser.Scene, private sprite: Phaser.Physics.Arcade.Sprite, private surface: (x: number, y: number) => SoundKey, private every = 330) {}
  update(delta: number) {
    const b = this.sprite.body as Phaser.Physics.Arcade.Body;
    if (!b || (b.velocity.x === 0 && b.velocity.y === 0)) {
      this.acc = this.every * 0.6; // first step comes quickly when you set off
      return;
    }
    this.acc += delta;
    if (this.acc < this.every) return;
    this.acc = 0;
    sfx(this.scene, this.surface(this.sprite.x, this.sprite.y), 0.35);
  }
}
