import Phaser from "phaser";
import { api } from "./api";
import * as chain from "./chain";
import { PlotScene } from "./game/PlotScene";
import { HomeScene } from "./game/HomeScene";
import { RoomScene } from "./game/RoomScene";
import { HallScene } from "./game/HallScene";
import { H, SquareScene, W } from "./game/SquareScene";
import { EV, bus, setSession, state } from "./state";
import { attachAudio } from "./game/audio";
import { collectStipend, initUI, loadLook, offerTutorial, refresh, showModal } from "./ui";

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: "game",
  width: W,
  height: H,
  pixelArt: true,
  backgroundColor: "#3f6b2d",
  physics: { default: "arcade", arcade: { debug: false } },
  scene: [SquareScene, RoomScene, HallScene, PlotScene, HomeScene],
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
});
attachAudio(game);
// The game claims the walking keys (arrows, W A S D, space, shift) so the page does not scroll. While a text box has the
// cursor it must let them through, or those letters and the space bar cannot be typed.
const typing = (el: EventTarget | null) => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable);
const letKeysThrough = () => {
  const kb = game.input.keyboard;
  if (kb) kb.preventDefault = !typing(document.activeElement);
};
document.addEventListener("focusin", letKeysThrough);
document.addEventListener("focusout", () => setTimeout(letKeysThrough));
// For poking at scenes from the console and from browser checks; dev builds only.
if (import.meta.env.DEV) (window as any).game = game;

// After the town is updated, a page left open still asks for the old build's files, which are gone. Load the new one
// instead of failing ("Failed to fetch dynamically imported module"). Once per minute at most, so it cannot loop.
window.addEventListener("vite:preloadError", (e) => {
  e.preventDefault();
  const last = Number(sessionStorage.getItem("townhall:reloaded") ?? 0);
  if (Date.now() - last < 60_000) return;
  sessionStorage.setItem("townhall:reloaded", String(Date.now()));
  location.reload();
});

initUI();
// The plot button: walk there if you are not already, then open the panel.
document.querySelector<HTMLButtonElement>("#topbar-plot")!.onclick = () => {
  const active = game.scene.getScenes(true)[0];
  const away = !!active && (active.scene.key !== "Plot" || state.visiting != null); // elsewhere, or on someone else's plot
  if (away) active.scene.start("Plot", { visit: null });
  setTimeout(() => bus.emit(EV.openPlot, false), away ? 400 : 0);
};
// Visiting from the town roll: walk to that citizen's plot.
bus.on(EV.visitPlot, (visit: { wallet: string; name: string; look: unknown }) => {
  const active = game.scene.getScenes(true)[0];
  if (!active) return;
  active.scene.start("Plot", { visit: visit.wallet === state.session?.wallet ? null : visit });
});

// The "best on a desktop" note on small screens (no inline handler: the page's content security policy forbids them).
document.querySelector("#desktop-note-go")?.addEventListener("click", () => document.querySelector("#desktop-note")?.classList.add("dismissed"));

(async () => {
  // A wallet saved on this device is shown at once, marked "reconnecting", while the passkey kit confirms
  // it against the chain in the background. The RPC can take many seconds on a slow morning; the town
  // should not look signed-out meanwhile. Nothing can move coins without the passkey prompt regardless.
  const saved = chain.savedSession();
  if (saved) {
    state.reconnecting = true;
    setSession(saved);
    void loadLook();
    // The tutorial offer needs only to know who you are, not your balance: make it now, not after the chain answers.
    offerTutorial(saved.wallet);
  }
  await refresh();
  const restored = await chain.restoreSession();
  state.reconnecting = false;
  if (restored) {
    setSession(restored);
    if (!saved) await loadLook();
    await collectStipend(true);
    await refresh();
    if (!saved) offerTutorial(restored.wallet); // a wallet that was not remembered: offer now that it is known
  } else {
    setSession(null);
    showModal("signin");
    // "I have been here before" always works: with a remembered wallet it reconnects it, otherwise the
    // browser shows every passkey it holds for this site.
  }
})();

// Keep the board fresh while the tab is open. In local dev the Worker's cron
// does not fire, so the app nudges the indexer itself.
setInterval(() => void refresh(), 30_000);
if (import.meta.env.DEV) setInterval(() => void api.indexNow().catch(() => {}), 60_000);
