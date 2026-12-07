/**
 * The citizen's plot record (house, yard, where things sit, what is put away):
 * cached per wallet in localStorage so the yard draws at once, kept on the
 * Worker so it follows you between devices. The register still decides what
 * you own; the Worker refuses a record that claims otherwise.
 */
import { api } from "./api";
import { EV, bus } from "./state";
import { DEFAULT_RECORD, type PlotRecord, foldStickers, parsePlot } from "../../shared/plot";

const key = (wallet: string) => `townhall:plot:${wallet}`;

export function cachedPlot(wallet: string): PlotRecord | null {
  try {
    const raw = localStorage.getItem(key(wallet));
    if (!raw) return null;
    const parsed = parsePlot(JSON.parse(raw), null);
    return parsed.ok ? parsed.plot : null;
  } catch {
    return null;
  }
}

export function cachePlot(wallet: string, plot: PlotRecord) {
  localStorage.setItem(key(wallet), JSON.stringify(plot));
}

/** The Worker's copy, or null when it has none (a first visit). Throws on network trouble. */
export async function fetchPlot(wallet: string): Promise<PlotRecord | null> {
  const r = await api.plot(wallet);
  return r.plot;
}

/**
 * Wallets with nothing cached on this device whose saved plot has not arrived yet. Until the register answers (with a
 * record, or with "first visit"), anything saved would be built from the defaults and would replace the real layout,
 * so nothing is cached or sent. A failed fetch keeps the hold; only an answer releases it.
 */
const held = new Set<string>();
/** Wallets whose copy the register has answered for in this page load, and wallets being asked about right now. */
const loaded = new Set<string>();
const loading = new Set<string>();
export const savesHeld = (wallet: string) => held.has(wallet);

/**
 * Bring this wallet's plot from the register, once per page load. Resolves "changed" when the cache was replaced,
 * "first" when the register has no record and neither has this device, "same" otherwise, and null when another
 * call is already asking or it has been answered before. Throws on network trouble, with the hold still in place.
 */
export async function syncPlot(wallet: string): Promise<"changed" | "first" | "same" | null> {
  if (loaded.has(wallet) || loading.has(wallet)) return null;
  const cached = cachedPlot(wallet);
  if (!cached) held.add(wallet);
  loading.add(wallet);
  try {
    const remote = await fetchPlot(wallet);
    loaded.add(wallet);
    held.delete(wallet);
    if (remote) {
      if (JSON.stringify(remote) === JSON.stringify(cached)) return "same";
      cachePlot(wallet, remote);
      return "changed";
    }
    return cached ? "same" : "first";
  } finally {
    loading.delete(wallet);
  }
}

/** Cache now, send in the background; a refusal from the Worker becomes a toast and the cache is rolled back to its copy. */
export function savePlot(wallet: string, plot: PlotRecord) {
  if (held.has(wallet)) return; // the register's copy has not arrived yet: keep nothing that could write over it
  cachePlot(wallet, plot);
  if (!/^C[A-Z2-7]{55}$/.test(wallet)) return; // a visitor: local only
  void api.savePlot(wallet, plot).catch(async (e: Error) => {
    bus.emit(EV.toast, /passkey|sign in/i.test(e.message) ? `Your plot was not saved: ${e.message}` : `Edmund would not file that: ${e.message}`, "err");
    try {
      const remote = await fetchPlot(wallet);
      cachePlot(wallet, remote ?? DEFAULT_RECORD);
      bus.emit(EV.plotChanged);
    } catch {
      /* keep the cache */
    }
  });
}

export const copyRecord = (p: PlotRecord): PlotRecord => {
  const copy: PlotRecord = {
    house: p.house, yard: p.yard, placed: { ...p.placed }, stored: [...p.stored], flipped: [...(p.flipped ?? [])], turned: [...(p.turned ?? [])], big: [...(p.big ?? [])],
    houseAt: p.houseAt ? { ...p.houseAt } : undefined, grid: 2, grand: p.grand === true, regalia: p.regalia === true,
  };
  foldStickers(copy); // a record from before the sticker pile: every working copy has the pile, and the next save writes it
  return copy;
};
