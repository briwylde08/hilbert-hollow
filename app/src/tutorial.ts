/**
 * The first-visit tutorial: three panels told by villagers, then a short tour
 * of the town. Copy lives in content/tutorial.json (facts checked against the
 * docs; see its _sources). Progress is kept per wallet in localStorage. The
 * tour never blocks play: it only borrows the prompt bar and the marker, and
 * marks whichever stop the player completes, in any order.
 */
import tutorial from "../../content/tutorial.json";
import { EV, bus, state } from "./state";

export type Panel = (typeof tutorial.panels)[number];
export type Stop = (typeof tutorial.tour)[number];
export const PANELS: Panel[] = tutorial.panels;
export const TOUR: Stop[] = tutorial.tour;
export const CLOSING: string = tutorial.closing;
export const GUIDE_HELLO: string = (tutorial as { guideHello?: string }).guideHello ?? "Mateo here. Stay close and I'll show you round.";
export const GUIDE_KEEP_UP: string = (tutorial as { keepUp?: string }).keepUp ?? "Keep up!";

/**
 * Where a page's video lives: app/public/video/tutorial/<page id>.mp4, unless the page names its own
 * "video" in the JSON. A page whose file is missing simply shows without one.
 */
export const panelVideo = (panel: Panel): string => (panel as { video?: string }).video ?? `video/tutorial/${panel.id}.mp4`;

/**
 * Who tells each page: the four narrators of the videos, as finished sprites (app/public/art/tellers/<key>/south.png).
 * Three of them walk the square and offer their page again (Edmund does it from his desk in the Town Hall); `panel` is the page each one opens, `short` how they
 * describe it. GUIDE leads the tour (his last page ends "Now let me show you around").
 */
export const TELLERS: Record<string, { name: string; short: string; panel: number; at?: "hall" }> = {
  midge: { name: "Midge", short: "the history of muxed accounts on Stellar", panel: 0 },
  edmund: { name: "Edmund", short: "why smart wallets needed something new", panel: 1, at: "hall" }, // at his desk in the Town Hall, not in the square
  mateo: { name: "Mateo", short: "how the politicians' addresses work in Hilbert Hollow", panel: 3 },
  tansy: { name: "Tansy", short: "what contract muxed accounts are for", panel: 4 },
};
export const GUIDE = "mateo";
export const tellerSprite = (key: string) => `art/tellers/${key}/south.png`;
export const tellerTexture = (key: string) => `art-teller-${key}`;

type Progress = { panel: number; tourStarted: boolean; done: boolean; stops: Record<string, boolean>; said: Record<string, boolean>; seen: boolean };
const FRESH: Progress = { panel: 0, tourStarted: false, done: false, stops: {}, said: {}, seen: false };

const key = () => `townhall:tutorial:${state.session?.wallet ?? "visitor"}`;
export function progress(): Progress {
  try {
    return { ...FRESH, stops: {}, said: {}, ...JSON.parse(localStorage.getItem(key()) ?? "{}") };
  } catch {
    return { ...FRESH, stops: {}, said: {} };
  }
}
export function saveProgress(p: Progress) {
  localStorage.setItem(key(), JSON.stringify(p));
}

/** True while the tour is on: started, not finished, not skipped. */
export function tourActive(): boolean {
  const p = progress();
  return p.tourStarted && !p.done;
}
/** The first stop not yet completed, or null. */
export function currentStop(): Stop | null {
  const p = progress();
  if (!p.tourStarted || p.done) return null;
  return TOUR.find((s) => !p.stops[s.id]) ?? null;
}

export function startTour() {
  const p = progress();
  p.tourStarted = true;
  p.seen = true;
  saveProgress(p);
  bus.emit(EV.tutorial);
}

/** Begin the tour again from its first stop, for someone who has already finished or skipped it. */
export function restartTour() {
  const p = progress();
  p.stops = {};
  p.said = {};
  p.done = false;
  saveProgress(p);
  startTour();
}

export function skipTutorial() {
  const p = progress();
  p.done = true;
  p.seen = true;
  saveProgress(p);
  bus.emit(EV.tutorial);
}

/** The guide has said a stop's line (or the hello): remembered so a scene change does not repeat it. */
export function sayStop(id: string): boolean {
  const p = progress();
  if (!p.tourStarted || p.done || p.said[id]) return false;
  p.said[id] = true;
  saveProgress(p);
  const stop = TOUR.find((s) => s.id === id);
  if (stop?.line) bus.emit(EV.tutorialCard, stop.line, null);
  return true;
}
export function hasSaid(id: string): boolean {
  return !!progress().said[id];
}

/**
 * Mark a stop done. If the guide has not yet said its line, the line shows as a
 * card now; when every stop is done, the closing line.
 */
export function completeStop(id: string) {
  const p = progress();
  if (!p.tourStarted || p.done || p.stops[id]) return;
  p.stops[id] = true;
  const stop = TOUR.find((s) => s.id === id);
  const unsaid = !!stop && !p.said[id];
  if (stop) p.said[id] = true;
  const allDone = TOUR.every((s) => p.stops[s.id]);
  if (allDone) p.done = true;
  saveProgress(p);
  bus.emit(EV.tutorial);
  if (unsaid && stop?.line) bus.emit(EV.tutorialCard, stop.line, allDone ? CLOSING : null);
  else if (allDone) bus.emit(EV.tutorialCard, CLOSING, null);
}
