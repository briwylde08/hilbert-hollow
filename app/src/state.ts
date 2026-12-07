/** Shared state between the HTML overlay and the Phaser scenes. */
import Phaser from "phaser";
import type { CitizenHistory, CycleInfo } from "./api";
import type { Session } from "./chain";
import type { Look } from "./look";

export const bus = new Phaser.Events.EventEmitter();

export const state = {
  session: null as Session | null,
  cycle: null as CycleInfo | null,
  balance: 0n,
  spent: 0n,
  picks: [] as (number | null)[],
  history: null as CitizenHistory | null,
  look: null as Look | null, // the citizen's chosen look; null until loaded (default derived from the wallet)
  name: "" as string,
  busy: false,
  /** The wallet whose plot is on screen when it is not your own. */
  visiting: null as string | null,
  reconnecting: false, // a saved wallet shown before the kit has confirmed it this load
  refreshed: false, // true once balance, spend and picks have been read from the chain this session
  lastCycle: null as number | null, // the cycle number we last showed, to notice a roll-over
  lastWeek: null as number | null, // the general-election week we last showed, to notice the reveal
};

/**
 * Make `next` the signed-in citizen (or nobody). When the wallet changes, everything known about the last one is
 * forgotten first, so the next citizen never sees another's balance, picks, prizes, name or look, and anything
 * still loading for the last wallet finds on arrival that it is no longer wanted.
 */
export function setSession(next: Session | null) {
  const changed = next?.wallet !== state.session?.wallet;
  if (changed) {
    state.balance = 0n;
    state.spent = 0n;
    state.picks = [];
    state.history = null;
    state.look = null;
    state.name = "";
    state.refreshed = false;
  }
  state.session = next;
  bus.emit(EV.session);
  if (changed) {
    bus.emit(EV.look);
    bus.emit(EV.history);
    bus.emit(EV.refreshed);
  }
}

/** Events the scenes and overlay exchange. */
export const EV = {
  session: "session", // session set or cleared
  refreshed: "refreshed", // state.cycle/balance/spent/picks updated
  history: "history", // state.history updated
  openDonate: "openDonate", // (politicianId)
  openBoard: "openBoard",
  openRequests: "openRequests", // the request board in the square
  openPlaque: "openPlaque",
  openMemorial: "openMemorial",
  donated: "donated", // (politicianId, hash)
  goto: "goto", // ("Square" | "Plot")
  look: "look", // state.look changed
  openRegistrar: "openRegistrar",
  openPlot: "openPlot", // the customize-plot panel
  openDoor: "openDoor", // knock on the Town Hall door
  enterHall: "enterHall", // the Town Hall door has let you in: the square walks you through it
  openTalk: "openTalk", // (key) a conversation or an inspectable thing inside the Town Hall
  openTreasury: "openTreasury", // the Treasury
  openLedger: "openLedger", // the Office of Receipts' public record
  openReceipt: "openReceipt", // (hash, politicianId) the clerk reads a donation's record
  openRun: "openRun", // (ministry) run for the people's seat, or see your campaign
  seats: "seats", // the seat registry refreshed
  plotChanged: "plotChanged", // the plot record changed; the scene redraws
  visitPlot: "visitPlot", // ({ wallet, name, look }) walk to another citizen's plot
  openRoll: "openRoll", // the town roll
  toast: "toast", // (text, kind?)
  tutorial: "tutorial", // tutorial progress changed
  tutorialCard: "tutorialCard", // (line, closing | null) a teller speaks after a tour stop
  openTutorial: "openTutorial", // (panelIndex) open the tutorial panels
} as const;

/** A stable color and hat for a wallet, so everyone's character is unique. */
export function avatarFor(wallet: string): { hue: number; hat: number; key: string } {
  let h = 0;
  for (const ch of wallet) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return { hue: h % 360, hat: (h >>> 8) % 4, key: `avatar-${h.toString(16)}` };
}
