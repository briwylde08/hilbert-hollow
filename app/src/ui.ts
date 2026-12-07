/**
 * The HTML overlay: top bar, sign-in, the podium's donate panel, the notice
 * board, the plaque, toasts. Scenes talk to it over the bus.
 */
import { VIDEOS_ON } from "./config";
import { esc } from "./esc";
import { BASE, api } from "./api";
import { GROUND_LABEL } from "../../shared/ground";
import { audioSettings, duckAudio, setMuted, uiSound } from "./game/audio";
import { DEFAULT_RECORD, HOUSES, HOUSE_DEFAULT, YARDS, type HouseStyle, type YardStyle, canGrow, fitsRect, houseRect, rectOf } from "../../shared/plot";
import { cachedPlot, copyRecord, fetchPlot, savePlot } from "./plotstore";
import { initHall, openDoor } from "./hall";
import { PANELS, TOUR, panelVideo, tellerSprite, completeStop, currentStop, progress, restartTour, saveProgress as saveTutorialProgress, skipTutorial, startTour } from "./tutorial";
import { activeSeat, allSeats, currentWeek, isSeatId, loadSeats, mySeat, personAt, personOf, seatOf, titledName } from "./seats";
import { earnedDrops } from "./drops";
import { shopNumber } from "../../shared/shop";
import * as chain from "./chain";
import { MINISTRIES, POLITICIANS, TOWN, byId, fridayArt, fridayPrizeOf, ministryOf } from "./content";
import { policiesFor, promiseOf } from "./policies";
import { artPath } from "./game/art";
import { homeOpen } from "./game/HomeScene";
import { EV, bus, setSession, state } from "./state";
import { BACKDROPS, DEFAULT_BACKDROP, PARTS, SPECIES, type Look, basePath, defaultLook, drawPreview, normalizeLook, speciesOf } from "./look";

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const xlm = (stroops: bigint | string | number) => (Number(stroops) / 10_000_000).toLocaleString(undefined, { maximumFractionDigits: 2 });

let countdownTimer: number | undefined;

export function initUI() {
  bus.on(EV.openDonate, (id: number) => openDonate(id));
  bus.on(EV.openBoard, () => openBoard());
  bus.on(EV.openRequests, () => void openRequests());
  bus.on(EV.openPlaque, () => openPlaque());
  bus.on(EV.openMemorial, () => openMemorial());
  bus.on(EV.openRegistrar, () => openRegistrar());
  $("#topbar-look").onclick = () => openRegistrar();
  $("#topbar-roll").onclick = () => void openRoll();
  // A top-bar button must not keep the keyboard after it is clicked: Enter belongs to the game.
  document.querySelectorAll<HTMLButtonElement>("#topbar button").forEach((b) => b.addEventListener("click", () => b.blur()));
  bus.on(EV.openRoll, () => void openRoll());
  bus.on(EV.openPlot, (first: boolean) => openPlot(!!first));
  // The account tab repaints as the chain answers, so it never sticks on the defaults it opened with.
  const repaintAccount = () => { if (state.session && $("#modal-registrar").classList.contains("open")) paintAccountTab(state.session.wallet); };
  bus.on(EV.refreshed, repaintAccount);
  bus.on(EV.look, repaintAccount);
  bus.on(EV.session, repaintAccount);
  bus.on(EV.openDoor, () => openDoor());
  bus.on(EV.openRun, (ministry: number) => openRun(ministry));
  bus.on(EV.openReceipt, (hash: string, politician: number) => openReceipt(hash, politician));
  // The tutorial: panels on request, cards when a tour stop completes, and the stops that complete from the overlay.
  bus.on(EV.openTutorial, (panel: number) => openTutorial(panel ?? 0));
  bus.on(EV.tutorialCard, (line: string, closing: string | null) => showTutorialCard(line, closing));
  bus.on(EV.openTreasury, () => completeStop("treasury"));
  bus.on(EV.openLedger, () => completeStop("receipts"));
  bus.on(EV.donated, () => completeStop("give"));
  $("#board-how").onclick = () => openTutorial(0, { fromBoard: true });
  $("#tut-card-ok").onclick = () => hideTutorialCard();
  $("#tut-card-skip").onclick = (e) => { e.preventDefault(); hideTutorialCard(); skipTutorial(); toast("Tour skipped. Any villager will tell it again if you ask, and the notice board has \"tutorial\".", ""); };
  window.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !($("#tut-card") as HTMLElement).hidden) { e.stopImmediatePropagation(); hideTutorialCard(); }
  }, true);
  bus.on(EV.toast, (text: string, kind?: string) => toast(text, kind));
  // Sound toggle in the top bar; the choice sticks per device.
  const soundBtn = $("#topbar-sound") as HTMLButtonElement;
  const paintSound = () => {
    const on = !audioSettings().muted;
    soundBtn.textContent = on ? "sound" : "muted";
    soundBtn.setAttribute("aria-pressed", String(on));
  };
  paintSound();
  soundBtn.addEventListener("click", () => {
    setMuted(!audioSettings().muted);
    paintSound();
  });
  bus.on(EV.session, () => renderTopBar());
  bus.on(EV.refreshed, () => renderTopBar());
  $("#signin-create").onclick = () => signIn("create");
  $("#signin-connect").onclick = () => signIn("connect");
  $("#signin-switch").onclick = () => signIn("switch");
  $("#topbar-signout").onclick = () => {
    chain.forgetSession();
    setSession(null);
    showModal("signin");
  };
  document.querySelectorAll<HTMLElement>("[data-close]").forEach((el) => (el.onclick = () => closeModals()));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeModals();
  });
  initHall({ showModal, closeModals, toast, copyAddress, openTutorial, openReceipt, openRun: (m) => void openRun(m) });
  renderTopBar();
  countdownTimer = window.setInterval(renderCountdown, 1000);
}

function busy(on: boolean) {
  state.busy = on;
  document.body.classList.toggle("busy", on);
}

export function showModal(name: string) {
  closeModals();
  uiSound("tick");
  $(`#modal-${name}`).classList.add("open");
  $("#overlay").classList.add("open");
  busy(true);
}

/** Set when a brand-new citizen is sent to the character panel: closing it, saved or not, opens the tutorial. */
let tutorialAfterRegistrar = false;

/** Hand the keyboard back to the game: a button that keeps focus would be pressed again by the next Enter or Space. */
function releaseFocus() {
  const el = document.activeElement as HTMLElement | null;
  if (el && el !== document.body && el.closest("#topbar, .modal")) el.blur();
}

export function closeModals() {
  releaseFocus();
  document.querySelector<HTMLVideoElement>("#tut-video")?.pause();
  document.querySelector<HTMLVideoElement>("#intro-video")?.pause();
  if (tutorialAfterRegistrar && $("#modal-registrar").classList.contains("open")) {
    tutorialAfterRegistrar = false;
    setTimeout(() => { if (state.session && !progress().seen && !document.querySelector(".modal.open")) openIntro(); }, 0);
  }
  document.querySelectorAll(".modal.open").forEach((m) => m.classList.remove("open"));
  $("#overlay").classList.remove("open");
  busy(false);
}

export function toast(text: string, kind = "") {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.textContent = text;
  $("#toasts").append(el);
  setTimeout(() => el.classList.add("show"), 10);
  setTimeout(() => {
    el.classList.remove("show");
    setTimeout(() => el.remove(), 400);
  }, 5000);
}

/* ---------- session ---------- */

async function signIn(mode: "create" | "connect" | "switch") {
  const btns = [$("#signin-create"), $("#signin-connect"), $("#signin-switch")] as HTMLButtonElement[];
  btns.forEach((b) => (b.disabled = true));
  $("#signin-status").textContent = mode === "create" ? "Creating your passkey and deploying your wallet…" : mode === "switch" ? "Pick a passkey…" : "Confirm your passkey…";
  try {
    const name = ($("#signin-name") as HTMLInputElement).value.trim() || `citizen-${Date.now().toString(36)}`;
    setSession(mode === "create" ? await chain.createSession(name) : await chain.connectSession(mode === "switch"));
    closeModals();
    toast(mode === "create" ? `Welcome to ${TOWN.name}. Your wallet is a contract with its own address.` : `Welcome back to ${TOWN.name}.`, "ok");
    // Offer the tutorial the moment the wallet is known, before the slow stipend and balance reads.
    if (mode !== "create") offerTutorial(state.session!.wallet);
    await loadLook();
    if (mode === "create") {
      const field = $("#registrar-name") as HTMLInputElement;
      field.value = name;
      field.dataset.wallet = state.session!.wallet;
      openRegistrar.startOnLook = true; // a new citizen picks a character first
      tutorialAfterRegistrar = true; // and gets the tutorial when that panel closes
      void openRegistrar();
    }
    await collectStipend(true, true);
    await refresh();
  } catch (e) {
    $("#signin-status").textContent = (e as Error).message;
  } finally {
    btns.forEach((b) => (b.disabled = false));
  }
}

/** Fetch the citizen's saved look (or derive the default from the wallet). */
export async function loadLook() {
  const w = state.session?.wallet;
  if (!w) return;
  try {
    const rec = await api.look(w);
    if (state.session?.wallet !== w) return; // someone else signed in while this was on its way
    state.look = rec.look ? normalizeLook(rec.look) : defaultLook(w);
    state.name = rec.name ?? "";
  } catch {
    if (state.session?.wallet !== w) return;
    state.look = defaultLook(w);
  }
  bus.emit(EV.look);
}

/** The day whose stipend this wallet is known to have, and when it was last asked for: a request that fails is tried again. */
let stipendFor: { wallet: string; cycle: number } | null = null;
let stipendAsked = 0;

/**
 * Ask for today's stipend. The desk only serves a wallet whose passkey has signed in at least once; `mayPrompt`
 * says whether this call may raise that passkey prompt (yes when the player just did something, no on a timer).
 */
export async function collectStipend(quiet = false, mayPrompt = false) {
  if (!state.session) return;
  stipendAsked = Date.now();
  try {
    const wallet = state.session.wallet;
    let r;
    try {
      r = await chain.requestStipend(wallet);
    } catch (e) {
      if (!mayPrompt || !/sign in with your passkey/i.test((e as Error).message)) throw e;
      const { sessionToken } = await import("./auth");
      await sessionToken(wallet); // signing in is what the desk is waiting for
      r = await chain.requestStipend(wallet);
    }
    if (state.cycle) stipendFor = { wallet, cycle: state.cycle.cycle };
    if (state.session?.wallet !== wallet) return; // this stipend was another wallet's: its balance is not the one on screen
    if (r.sent > 0n) toast(`The town topped you up: +${xlm(r.sent)} testnet XLM, now ${xlm(r.balance)} XLM.`, "ok");
    else if (!quiet) toast(`You already have ${xlm(r.balance)} XLM today.`);
    state.balance = r.balance;
    bus.emit(EV.refreshed);
  } catch (e) {
    if (!quiet) toast(`Stipend: ${(e as Error).message}`, "err");
  }
}

/** One refresh at a time: a second call while one is running waits for it, so nothing is announced twice. */
let refreshing: Promise<void> | null = null;
export function refresh(): Promise<void> {
  if (!refreshing) refreshing = refreshOnce().finally(() => { refreshing = null; });
  return refreshing;
}

/** A week that has closed by the clock and whose result has not been announced yet. */
let awaitingReveal: number | null = null;

async function refreshOnce() {
  try {
    state.cycle = await api.cycle();
    cycleDeadline = Date.now() + state.cycle.secondsLeft * 1000;
  } catch {
    /* board offline; keep last */
  }
  void loadSeats();
  // Today's stipend has not arrived (the request failed, or the day turned while this tab slept): ask again, at most twice a minute.
  if (state.session && state.cycle && (stipendFor?.wallet !== state.session.wallet || stipendFor.cycle !== state.cycle.cycle) && Date.now() - stipendAsked > 30_000) void collectStipend(true);
  // The cycle rolled over while you were here: say so, so a gift that just closed does not look lost.
  const now = state.cycle?.cycle ?? null;
  if (now != null && state.lastCycle != null && now !== state.lastCycle) {
    const closed = state.lastCycle;
    const mine = (state.history?.donations ?? []).filter((d) => d.cycle === closed);
    toast(
      mine.length
        ? `Day ${closed + 1} closed. Your ${mine.length === 1 ? "donation is" : "donations are"} on the record; the budget and lock-ins reset for day ${now + 1}. Results on the notice board and your plot shortly.`
        : `Day ${closed + 1} closed. A fresh budget for day ${now + 1}.`,
      "ok"
    );
    uiSound("tick");
    // A new cycle, a new stipend: top the wallet back up without waiting for a reload.
    if (state.session) void collectStipend(true);
  }
  if (now != null) state.lastCycle = now;
  // The general election closed while you were here: announce the winner. The week turns with the clock, and the
  // register writes the result a little after, so the closed week waits here until its row has arrived.
  try {
    const wk = await api.week();
    if (state.lastWeek != null && wk.week !== state.lastWeek) awaitingReveal = state.lastWeek;
    state.lastWeek = wk.week;
    if (awaitingReveal != null) {
      const closed = awaitingReveal;
      const r = await api.weeks();
      const last = r.weeks.find((w) => w.week === closed);
      // No row yet: the count is still going. Say nothing, and look again on the next refresh.
      if (last) {
        awaitingReveal = null;
        const winner = last.winner != null ? personOf(last.winner) : null;
        const mine = (state.history?.weeks ?? []).find((w) => w.week === closed);
        toast(
          winner
            ? `The general election for week ${closed} is decided: ${winner.name} takes it with ${fridayPrizeOf(winner, closed).name}.${mine ? (mine.champion === winner.id ? " Your champion won; the landmark is on your plot." : " Your champion lost; a sticker is on your plot.") : ""}`
            : `Week ${closed} closed with no general: nobody gave that week.`,
          "ok"
        );
        uiSound("chime");
      }
    }
  } catch {
    /* the board will say */
  }
  if (state.session) {
    const w = state.session.wallet;
    // A read that fails leaves what is already known in place. That is always this wallet's own, or nothing: the
    // state is emptied whenever the wallet changes (setSession).
    const [bal, cs, hist] = await Promise.all([
      chain.xlmBalance(w).catch(() => null),
      chain.citizenState(w, MINISTRIES.length).catch(() => null),
      api.citizen(w, true).catch(() => null),
    ]);
    // Another citizen signed in, or this one signed out, while these were on their way: they are not for the screen. Read again for whoever is here now.
    if (state.session?.wallet !== w) return refreshOnce();
    if (bal != null) state.balance = bal;
    if (cs) { state.spent = cs.spent; state.picks = cs.picks; }
    if (hist) state.history = hist;
    if (bal != null && cs) state.refreshed = true; // until the chain has answered for this wallet, its balance and picks are not known
    bus.emit(EV.history);
  }
  bus.emit(EV.refreshed);
}

/* ---------- top bar ---------- */

/**
 * What the citizen can still give today: what the Town Hall's daily budget has left, or what the wallet holds if
 * that is less. A prize bought at the notice board is paid outside `donate`, so it empties the wallet without
 * touching the budget the contract counts.
 */
function leftToGive(budget: bigint): bigint {
  const byBudget = budget - state.spent;
  // The wallet's balance only caps it once today's stipend is known to have arrived: before that a low balance
  // means "not topped up yet", and donating is what goes and fetches the stipend.
  const toppedUp = state.refreshed && !!state.session && stipendFor?.wallet === state.session.wallet && stipendFor.cycle === state.cycle?.cycle;
  const left = toppedUp && state.balance < byBudget ? state.balance : byBudget;
  return left > 0n ? left : 0n;
}

function renderTopBar() {
  const s = state.session;
  $("#topbar-wallet").textContent = s ? `${s.wallet.slice(0, 4)}…${s.wallet.slice(-4)}${state.reconnecting ? " · reconnecting…" : ""}` : "not signed in";
  $("#topbar-balance").textContent = s ? `${xlm(state.balance)} XLM` : "—";
  const budget = state.cycle ? BigInt(state.cycle.budget) : 100_000_000n;
  $("#topbar-budget").textContent = s ? `${xlm(leftToGive(budget))} of ${xlm(budget)} XLM left to give` : "—";
  renderCountdown();
}

function renderCountdown() {
  const c = state.cycle;
  if (!c) return ($("#topbar-cycle").textContent = "day —");
  // Count down against the register's own "seconds left" (noted when the day was read), not this device's clock,
  // which may run fast or slow.
  const left = Math.max(0, Math.floor(((cycleDeadline ?? new Date(c.closesAt).getTime()) - Date.now()) / 1000));
  const h = Math.floor(left / 3600), m = Math.floor((left % 3600) / 60), s = left % 60;
  $("#topbar-cycle").textContent = `day ${c.cycle + 1} closes in ${h ? h + "h " : ""}${m}m ${s.toString().padStart(2, "0")}s`;
  // At zero, ask the register whether the day has turned, every few seconds until it has: not once a second.
  if (left === 0 && countdownTimer && Date.now() - zeroAsked > 5000) {
    zeroAsked = Date.now();
    void refresh();
  }
}
/** When the day closes, on this device's clock: now plus the seconds the register said were left. */
let cycleDeadline: number | null = null;
let zeroAsked = 0;

/* ---------- donate panel ---------- */

/** Fill an element with plain text and bold runs, without going through innerHTML (names can be citizen-written). */
function setRich(sel: string, ...parts: (string | { b: string })[]) {
  $(sel).replaceChildren(...parts.map((part) => (typeof part === "string" ? part : Object.assign(document.createElement("b"), { textContent: part.b }))));
}

/** Wire a row of tabs to their panes and show the first: [tab selector, pane selector] pairs. */
function wireTabs(pairs: [string, string][]) {
  const show = (tabSel: string) => {
    for (const [t, pn] of pairs) { $(t).classList.toggle("on", t === tabSel); ($(pn) as HTMLElement).hidden = t !== tabSel; }
  };
  for (const [t] of pairs) ($(t) as HTMLButtonElement).onclick = () => { show(t); uiSound("tick"); };
  show(pairs[0][0]);
}

function openDonate(id: number) {
  const p = personOf(id);
  if (!p || !state.session) return showModal("signin");
  const seat = isSeatId(id) ? seatOf(id) : undefined;
  if (seat && seat.wallet === state.session.wallet) return openRun(seat.ministry); // your own lectern: your campaign, not a gift
  const m = ministryOf(p.ministry);
  const budget = state.cycle ? BigInt(state.cycle.budget) : 100_000_000n;
  const left = leftToGive(budget);
  const pick = state.picks[p.ministry];
  const locked = pick != null && pick !== p.id;
  $("#donate-name").textContent = `${p.name}, ${p.title}`;
  $("#donate-ministry").textContent = m.name;
  $("#donate-ministry").style.background = m.color;
  $("#donate-ministry").style.color = m.ink;
  $("#donate-quote").textContent = seat ? `${p.name}'s platform: “${p.quote}”` : `${p.name}'s position: “${p.quote}”`;
  // Today's promise: the generated policy when there is one, the standing item otherwise.
  const cycle = state.cycle?.cycle ?? 0;
  const img = $("#donate-sprite") as HTMLImageElement;
  img.hidden = true;
  $("#donate-pitch").textContent = "…";
  $("#donate-item").textContent = "";
  // What else a day's backers get: the politician's piece of ground if they win, a sticker if they lose.
  $("#donate-extra").textContent = `Backers also get ${GROUND_LABEL[p.id] ?? (seat ? "a run of campaign bunting" : "a piece of ground")} for their yard. If ${p.name} loses the day, you get an "I Donated" sticker instead.`;
  // Friday's landmark, on its own tab: the picture, what it is, and when it lands.
  wireTabs([["#donate-tab-today", "#donate-pane-today"], ["#donate-tab-friday", "#donate-pane-friday"]]);
  const landmark = fridayPrizeOf(p, currentWeek()); // this week's of the ten
  setRich("#donate-friday", `If ${p.name} is your champion this week and wins the general election on Friday, `, { b: landmark.name }, " lands on your plot.");
  $("#donate-friday-desc").textContent = landmark.description;
  const lm = $("#donate-landmark") as HTMLImageElement;
  const lmSrc = seat ? (seat.landmark?.sprite ? `${BASE}${seat.landmark.sprite}` : null) : fridayArt(p.id, landmark.index);
  lm.hidden = !lmSrc;
  ($("#donate-lm-making") as HTMLElement).hidden = !!lmSrc;
  ($("#donate-making") as HTMLElement).hidden = true;
  if (lmSrc) { lm.src = lmSrc; lm.alt = landmark.name; }
  void promiseOf(p, cycle).then((pr) => {
    if (($("#donate-name").textContent ?? "").indexOf(p.name) !== 0) return; // the panel moved on
    $("#donate-pitch").textContent = `“${pr.pitch}”`;
    setRich("#donate-item", `If ${p.name} wins today, every backer gets `, { b: pr.item.label }, ".");
    if (pr.sprite) {
      img.src = pr.sprite;
      img.alt = pr.item.label;
      img.hidden = false;
    } else {
      // A written item whose picture is not back yet (a new candidate's first minute): say so instead of showing nothing.
      ($("#donate-making") as HTMLElement).hidden = !(seat || pr.generated);
      // Still being drawn (or just generated): look again every few seconds while this panel stays open.
      let tries = 0;
      const again = () => {
        if (($("#donate-name").textContent ?? "").indexOf(p.name) !== 0 || !$("#modal-donate").classList.contains("open") || tries++ > 20) return;
        void promiseOf(p, cycle).then((pr2) => {
          if (pr2.sprite) {
            img.src = pr2.sprite;
            img.alt = pr2.item.label;
            img.hidden = false;
            ($("#donate-making") as HTMLElement).hidden = true;
            $("#donate-pitch").textContent = `“${pr2.pitch}”`;
            setRich("#donate-item", `If ${p.name} wins today, every backer gets `, { b: pr2.item.label }, ".");
          } else setTimeout(again, 3000);
        });
      };
      setTimeout(again, 3000);
    }
  });
  $("#donate-w").textContent = chain.wAddress(p.id);
  ($("#donate-copy") as HTMLButtonElement).onclick = () => copyAddress(p.id);
  const input = $("#donate-amount") as HTMLInputElement;
  const max = Number(left) / 10_000_000;
  input.max = String(max);
  input.value = String(Math.min(1, max));
  $("#donate-left").textContent = `${xlm(left)} XLM left today`;
  const status = $("#donate-status");
  const btn = $("#donate-go") as HTMLButtonElement;
  if (locked) {
    const other = personOf(pick!);
    status.textContent = `You already backed ${other?.name ?? pick} in ${m.name} today. Locked in.`;
    btn.disabled = true;
  } else if (left <= 0n) {
    status.textContent = state.spent >= budget ? "You have donated your whole budget today. Come back after the day closes." : "Your wallet is empty today, so there is nothing left to give. Come back after the day closes.";
    btn.disabled = true;
  } else {
    status.textContent = pick === p.id ? `You already back ${p.name}. Adding more is allowed.` : "";
    btn.disabled = false;
  }
  btn.onclick = () => doDonate(p.id, Number(input.value));
  showModal("donate");
}

async function doDonate(id: number, amountXlm: number) {
  const p = personOf(id)!;
  const btn = $("#donate-go") as HTMLButtonElement;
  const status = $("#donate-status");
  if (!(amountXlm > 0)) return (status.textContent = "Enter an amount.");
  btn.disabled = true;
  btn.classList.add("waiting");
  const STAGES: Record<chain.DonateStage, [string, string]> = {
    checking: ["Checking", "The Town Hall is checking your budget and your pick for this ministry."],
    sign: ["Confirm with your passkey", "Your passkey signs the call. Nothing moves until you confirm."],
    ledger: ["Waiting for the ledger", "Signed. The town is paying the fee and the ledger is closing. About ten seconds on testnet."],
  };
  const stage = (s: chain.DonateStage) => {
    btn.textContent = STAGES[s][0];
    status.textContent = STAGES[s][1];
  };
  try {
    // Short of coins: today's stipend may not have reached this wallet yet. Ask for it before giving up.
    if (state.balance < BigInt(Math.round(amountXlm * 10_000_000))) await collectStipend(true, true);
    const r = await chain.donate(state.session!.wallet, id, amountXlm, stage);
    status.textContent = "";
    closeModals();
    toast(`You donated ${amountXlm} XLM to ${p.name}. On the record, tagged #${p.id}.`, "ok");
    uiSound("coin");
    bus.emit(EV.donated, id, r.hash);
    if (r.hash) openReceipt(r.hash, id);
    await refresh();
    // The chain and the register lag a few seconds; refresh again then.
    void api.indexNow().then(refresh).catch(() => {});
    setTimeout(() => void refresh(), 6000);
  } catch (e) {
    const why = (e as Error).message;
    status.textContent = /^The Town Hall /.test(why) ? why : `The Town Hall refused: ${why}`;
  } finally {
    btn.disabled = false;
    btn.classList.remove("waiting");
    btn.textContent = "Donate, with your passkey";
  }
}

function toastLink(label: string, href: string) {
  const el = document.createElement("div");
  el.className = "toast";
  const a = document.createElement("a");
  a.href = href;
  a.target = "_blank";
  a.textContent = label;
  el.append(a);
  $("#toasts").append(el);
  setTimeout(() => el.classList.add("show"), 10);
  setTimeout(() => {
    el.classList.remove("show");
    setTimeout(() => el.remove(), 400);
  }, 9000);
}

/* ---------- memorial, notice board and plaque ---------- */

function openMemorial() {
  showModal("memorial");
  const [l1, l2] = TOWN.memorial.plaque;
  $("#memorial-body").innerHTML = `
    <p class="inscription">${l1}<br />${l2}</p>
    <p class="muted">${TOWN.memorial.statue}</p>`;
}

async function openBoard(tab: "today" | "general" = "today") {
  showModal("board");
  const panes: [string, string][] = [["#board-tab-today", "#board-body"], ["#board-tab-general", "#board-general"], ["#board-tab-source", "#board-source"]];
  const show = (tabSel: string) => {
    for (const [t, pn] of panes) { $(t).classList.toggle("on", t === tabSel); ($(pn) as HTMLElement).hidden = t !== tabSel; }
  };
  for (const [t] of panes) ($(t) as HTMLButtonElement).onclick = () => { show(t); uiSound("tick"); };
  show(tab === "general" ? "#board-tab-general" : "#board-tab-today");
  const body = $("#board-body");
  body.innerHTML = "<p>Reading the register…</p>";
  try {
    const s = await api.standings();
    const promised = await policiesFor(s.cycle);
    const labelOf = (p: (typeof POLITICIANS)[number]) => promised.get(p.id)?.item?.label ?? p.item.label;
    const rows = MINISTRIES.map((m) => {
      const list = s.ministries[String(m.index)] ?? [];
      const seat = activeSeat(m.index);
      const field = [...POLITICIANS.filter((p) => p.ministry === m.index), ...(seat ? [personOf(seat.politician)!] : [])];
      const lines = field
        .map((p) => {
          const st = list.find((x) => x.politician === p.id);
          return { p, total: st ? BigInt(st.total) : 0n, backers: st?.backers ?? 0 };
        })
        .sort((a, b) => (a.total < b.total ? 1 : a.total > b.total ? -1 : 0));
      const leader = lines[0]?.total > 0n ? lines[0].p.id : null;
      return `<h3 style="color:${m.color}">${m.name}</h3><p class="muted" style="margin-top:-4px">${m.governs}.</p><table>${lines
        .map(
          (l) =>
            `<tr class="${l.p.id === leader ? "lead" : ""}"><td>${esc(l.p.name)}${isSeatId(l.p.id) ? ' <span class="muted">(citizen, running for office)</span>' : ""}</td><td>${esc(labelOf(l.p))}</td><td class="num">${xlm(l.total)} XLM</td><td class="num">${l.backers} backer${l.backers === 1 ? "" : "s"}</td></tr>`
        )
        .join("")}</table>${(s.selfGifts ?? [])
        .filter((g) => personOf(g.politician)?.ministry === m.index)
        .map((g) => `<p class="muted">${xlm(g.total)} XLM from the candidate ${esc(personOf(g.politician)?.name ?? g.politician)}, to their own seat. In the treasury, tagged with their number. Not counted.</p>`)
        .join("")}${!seat ? `<p class="muted">Nobody is running for office here. Walk to the Run for Office lectern inside and press Enter.</p>` : ""}`;
    }).join("");
    const steps = s.steps.length
      ? `<details class="fold"><summary>Donations that didn't count</summary><p class="muted">Sent directly to a politician's W address, not given at a lectern. The "how donations are counted" tab says why these don't count.</p>${s.steps
          .map((x) => `<p>${xlm(x.total)} XLM was donated to ${esc(personOf(x.politician)?.name ?? `#${x.politician}`)}. Not counted.</p>`)
          .join("")}</details>`
      : "";
    // The most recent closed cycle that had a winner, so a race that just closed is still readable
    // (on the ten-minute testnet most cycles are empty; on the daily clock this is usually yesterday).
    let last = "";
    try {
      const r = await api.results();
      const latest = Math.max(...r.results.filter((x) => x.politician != null).map((x) => x.cycle), -1);
      const won = r.results.filter((x) => x.cycle === latest && x.politician != null);
      if (won.length) {
        const promisedThen = await policiesFor(latest);
        last = `<h3>${latest === s.cycle - 1 ? "Yesterday" : "Last result"} (day ${latest + 1})</h3><table>${won
          .map((x) => {
            const p = personOf(x.politician!);
            const item = promisedThen.get(x.politician!)?.item?.label ?? p?.item.label ?? "their prize";
            return `<tr><td>${MINISTRIES[x.ministry]?.name ?? x.ministry}</td><td>${esc(p?.name ?? x.politician)}</td><td>${esc(item)}</td><td class="num">${xlm(x.total)} XLM</td></tr>`;
          })
          .join("")}</table><p class="muted">Backers of each winner found that on their plot.</p>`;
      }
    } catch {
      /* no results yet */
    }
    // The general election: the week so far, as a reveal of the record builds.
    let general = "";
    try {
      const wk = await api.week();
      const mine = (state.history?.weeks ?? []).find((w) => w.week === wk.week);
      const left = wk.secondsLeft;
      const when = left > 3600 ? `${Math.floor(left / 3600)}h ${Math.floor((left % 3600) / 60)}m` : `${Math.floor(left / 60)}m ${left % 60}s`;
      const roleName = (f: (typeof wk.finalists)[number]) => (f.role === "champion" ? `winner of ${MINISTRIES[f.ministry ?? 0]?.name ?? "a ministry"}` : "wildcard");
      const table = wk.finalists.length
        ? `<table>${wk.finalists
            .map((f) => `<tr class="${f.politician === wk.winner ? "lead" : ""}"><td>${esc(personOf(f.politician)?.name ?? f.politician)}</td><td class="muted">${roleName(f)}</td><td class="num">${f.wins} win${f.wins === 1 ? "" : "s"}</td><td class="num">${xlm(f.chest)} XLM</td></tr>`)
            .join("")}</table>`
        : `<p class="muted">No finalists yet this week. Back someone and they are in the running.</p>`;
      const leader = wk.winner != null ? personOf(wk.winner) : null;
      let lastWeek = "";
      try {
        const done = (await api.weeks()).weeks.find((w) => w.winner != null);
        const w = done ? personOf(done.winner!) : null;
        if (done) lastWeek = `<h3>Last general election</h3><p>Week ${done.week}: <b>${esc(w?.name ?? done.winner)}</b>, ${esc(w ? fridayPrizeOf(w, done.week).name : "their landmark")}.</p>`;
      } catch {
        /* no closed weeks yet */
      }
      general = `<h3>How the general election works</h3>
        <p>Every week, one candidate wins the general election. Every donation you make counts twice: once for that day's race, and once toward the general election.</p>
        <p><b>Your champion</b> is whoever you gave the most to this week. If you gave two candidates the same and one of them wins, the winner counts as yours.</p>
        <p><b>The winner</b> is ${wk.winnerBy === "chest" ? "the candidate who has received the most XLM in donations by the end of the week" : "the candidate most citizens chose as their champion"}. If your champion wins, their landmark lands on your plot. If your champion loses, you get a sticker.</p>
        <h3>Week ${wk.week}, closes in ${when}</h3>
        ${table}
        ${leader ? `<p>If it closed now: <b>${esc(leader.name)}</b> takes it, and every citizen whose champion is ${esc(leader.name)} gets ${esc(fridayPrizeOf(leader, wk.week).name)}.</p>` : ""}
        ${mine ? `<p>Your champion this week: <b>${esc(personOf(mine.champion)?.name ?? mine.champion)}</b>.</p>` : state.session ? `<p class="muted">You have not given this week, so you have no champion yet.</p>` : ""}
        <h3>What each finalist's landmark would be</h3>
        ${wk.finalists.length ? wk.finalists.map((f) => { const p = personOf(f.politician); const lm = p ? fridayPrizeOf(p, wk.week) : null; return p && lm ? `<p><b>${esc(p.name)}</b>: ${esc(lm.name)}. <span class="muted">${esc(lm.description)}</span></p>` : ""; }).join("") : `<p class="muted">Nobody is in the running yet.</p>`}
        ${lastWeek}`;
    } catch {
      /* no week data */
    }
    body.innerHTML = `<p><b>What this shows:</b> who is ahead in today's races and in the general election.</p>
      <p><b>Where it comes from:</b> the town's register, which adds up the donation events it has copied from Stellar. The "how donations are counted" tab goes through it step by step.</p>
      <p class="muted">Day ${s.cycle + 1}.</p>${rows}${steps}${last}${await shopHtml(s.cycle - 1, BigInt(s.budget))}`;
    body.querySelectorAll<HTMLButtonElement>("button[data-prize]").forEach((b) => (b.onclick = () => offerPrize(s.cycle - 1, Number(b.dataset.prize), b.dataset.label ?? "their prize", BigInt(s.budget), s.closesAt)));
    $("#board-general").innerHTML = general || `<p class="muted">The general election has not started counting yet.</p>`;
  } catch (e) {
    body.innerHTML = `<p class="err">The notice board is blank: ${esc((e as Error).message)}</p>`;
  }
}

/* ---------- the request board in the square ---------- */

/** What citizens would like the town to do next. Anyone may read it; pinning and seconding need a signed-in citizen. */
async function openRequests() {
  showModal("requests");
  const list = $("#requests-list");
  const status = $("#requests-status");
  const input = $("#requests-text") as HTMLTextAreaElement;
  const post = $("#requests-post") as HTMLButtonElement;
  const count = $("#requests-count");
  status.textContent = "";
  ($("#requests-form") as HTMLElement).hidden = !state.session;
  const counter = () => (count.textContent = `${input.value.trim().length} of 200`);
  input.oninput = counter;
  counter();
  const wallet = state.session?.wallet ?? null;
  const paint = async () => {
    try {
      const { requests } = await api.requests(wallet);
      if (!$("#modal-requests").classList.contains("open")) return;
      list.innerHTML = requests.length
        ? requests
            .map((r) => {
              const tally = r.seconds === 0 ? "" : `seconded by ${r.seconds}`;
              const action = !wallet
                ? ""
                : r.mine
                  ? `<button data-remove="${r.id}">take it down</button>`
                  : `<button data-second="${r.id}" data-on="${r.seconded ? "0" : "1"}">${r.seconded ? "seconded ✓" : "second it"}</button>`;
              return `<div class="card"><p style="margin:0 0 4px">${esc(r.text)}</p><p class="muted" style="margin:0;font-size:12px">${esc(r.mine ? "you" : r.by)}, day ${r.day}${tally ? ` · ${tally}` : ""} ${action}</p></div>`;
            })
            .join("")
        : `<p class="muted">Nothing is pinned yet. Be the first.</p>`;
      if (!wallet) list.innerHTML += `<p class="muted">Sign in to pin a request or second one.</p>`;
      list.querySelectorAll<HTMLButtonElement>("button[data-second]").forEach((b) => (b.onclick = () => act(b, () => api.secondRequest(wallet!, Number(b.dataset.second), b.dataset.on === "1"))));
      list.querySelectorAll<HTMLButtonElement>("button[data-remove]").forEach((b) => (b.onclick = () => act(b, () => api.removeRequest(wallet!, Number(b.dataset.remove)))));
    } catch (e) {
      list.innerHTML = `<p class="err">The board is blank: ${esc((e as Error).message)}</p>`;
    }
  };
  const act = async (b: HTMLButtonElement, go: () => Promise<unknown>) => {
    b.disabled = true;
    try {
      await go();
      uiSound("tick");
      await paint();
    } catch (e) {
      status.textContent = (e as Error).message;
      b.disabled = false;
    }
  };
  post.onclick = async () => {
    const text = input.value.trim();
    if (!wallet || !text) return;
    post.disabled = true;
    status.textContent = "Edmund is reading it before it goes up…";
    try {
      await api.postRequest(wallet, text);
      input.value = "";
      counter();
      status.textContent = "Pinned. Thank you.";
      uiSound("paper");
      await paint();
    } catch (e) {
      status.textContent = (e as Error).message;
    } finally {
      post.disabled = false;
    }
  };
  list.innerHTML = "<p>Reading the board…</p>";
  await paint();
}

/* ---------- the counter for missed prizes (shared/shop.ts) ---------- */

/** Yesterday's prizes. Each can be bought today, and only today, for a whole day's stipend. */
async function shopHtml(day: number, price: bigint): Promise<string> {
  if (day < 0) return "";
  const promised = await policiesFor(day);
  const ids = [...new Set([...POLITICIANS.map((p) => p.id), ...promised.keys()])].filter((id) => personOf(id)).sort((a, b) => a - b);
  const have = new Set<number>();
  for (const d of state.history?.donations ?? []) if (d.cycle === day && d.status === "won") have.add(d.politician);
  for (const b of state.history?.purchases ?? []) if (b.cycle === day) have.add(b.politician);
  const rows: string[] = [];
  for (const id of ids) {
    const p = personOf(id)!;
    const pr = await promiseOf(p, day);
    const art = pr.sprite ? `<img src="${esc(pr.sprite)}" alt="" width="32" height="32" style="image-rendering:pixelated;vertical-align:middle;margin-right:6px" />` : "";
    const action = have.has(id) ? `<span class="muted">on your plot</span>` : `<button data-prize="${id}" data-label="${esc(pr.item.label)}">Buy, ${xlm(price)} XLM</button>`;
    rows.push(`<tr><td>${esc(p.name)}</td><td>${art}${esc(pr.item.label)}</td><td class="num">${action}</td></tr>`);
  }
  return `<h3>Missed a prize yesterday?</h3>
    <p>For one day after a race closes, any prize from it can be bought for a whole day's stipend. Buy one and you have nothing left to donate today.</p>
    <table>${rows.join("")}</table><div id="shop-detail"></div>`;
}

function offerPrize(day: number, id: number, label: string, price: bigint, closesAt: string) {
  if (!state.session) return showModal("signin");
  const p = personOf(id);
  if (!p) return;
  const number = shopNumber(day, id);
  const box = $("#shop-detail");
  box.innerHTML = `<div class="card">
      <h4>${esc(label)}, from ${esc(p.name)}</h4>
      <p>The price is ${xlm(price)} testnet XLM, the whole of today's stipend.</p>
      <p>You pay the Town Hall directly, at its address with the number <b>${number}</b> on the end. That number names this prize:<br /><span class="addr">${chain.wAddress(number)}</span></p>
      <p class="muted">The Town Hall's donate function is not called, so this counts toward no race and is paid out to nobody. The register reads the number on your payment and puts the prize on your plot.</p>
      <button id="shop-go">Pay ${xlm(price)} XLM, with your passkey</button>
      <p id="shop-status" class="muted"></p>
    </div>`;
  box.scrollIntoView({ block: "nearest" });
  ($("#shop-go") as HTMLButtonElement).onclick = () => void buyPrize(day, id, label, price, closesAt);
}

async function buyPrize(day: number, id: number, label: string, price: bigint, closesAt: string) {
  const btn = $("#shop-go") as HTMLButtonElement;
  const status = $("#shop-status");
  // A payment that reaches the ledger after the day closes buys nothing, so stop taking them a little before.
  if (Date.parse(closesAt) - Date.now() < 120_000) return (status.textContent = "The day is about to close, and a payment that lands after it buys nothing. This prize can no longer be bought.");
  btn.disabled = true;
  btn.classList.add("waiting");
  const STAGES: Record<chain.DonateStage, [string, string]> = {
    checking: ["Checking", "Checking that your wallet holds the price."],
    sign: ["Confirm with your passkey", "Your passkey signs the payment. Nothing moves until you confirm."],
    ledger: ["Waiting for the ledger", "Signed. The town is paying the fee and the ledger is closing. About ten seconds on testnet."],
  };
  try {
    if (state.balance < price) await collectStipend(true, true); // today's stipend may not have reached this wallet yet
    if (state.balance < price) {
      status.textContent = `You have ${xlm(state.balance)} XLM. A prize costs the whole stipend, and some of today's is already spent.`;
      return;
    }
    const r = await chain.buyPrize(state.session!.wallet, day, id, price, (st) => {
      btn.textContent = STAGES[st][0];
      status.textContent = STAGES[st][1];
    });
    closeModals();
    toast(`You bought ${label}. It will be on your plot in a moment.`, "ok");
    uiSound("coin");
    if (r.hash) toastLink("See the payment", chain.explorer.explorerTx(r.hash));
    await refresh();
    // The chain and the register lag a few seconds; refresh again then.
    void api.indexNow().then(refresh).catch(() => {});
    setTimeout(() => void refresh(), 6000);
  } catch (e) {
    const why = (e as Error).message;
    status.textContent = /^The Town Hall /.test(why) ? why : `The payment was refused: ${why}`;
  } finally {
    if (btn.isConnected) {
      btn.disabled = false;
      btn.classList.remove("waiting");
      btn.textContent = `Pay ${xlm(price)} XLM, with your passkey`;
    }
  }
}

function openPlaque() {
  showModal("plaque");
  $("#plaque-body").innerHTML = `
    <p class="inscription">THE TOWN HALL TREASURY</p>
    <p>The Treasury is kept inside, at the back of the hall.</p>
    <p class="muted">The doors are just to your left.</p>`;
}

/* ---------- the registrar: pick your look ---------- */

const baseImages = new Map<string, HTMLImageElement>();
function baseImage(species: string, id: number): Promise<HTMLImageElement> {
  const path = `/${basePath(species, id)}`;
  const have = baseImages.get(path);
  if (have) return Promise.resolve(have);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      baseImages.set(path, img);
      resolve(img);
    };
    img.onerror = () => reject(new Error(`base ${species}/${id} missing`));
    img.src = path;
  });
}

async function openRegistrar() {
  if (!state.session) return showModal("signin");
  const wallet = state.session.wallet;
  // Opened before this wallet's name and look have arrived: wait for them, so the form is not filled from nothing.
  if (state.look == null) await loadLook();
  if (state.session?.wallet !== wallet) return;
  const look: Look = normalizeLook({ ...(state.look ?? defaultLook(wallet)) });
  const nameInput = $("#registrar-name") as HTMLInputElement;
  // The field belongs to one wallet: whatever the last citizen typed or was called is never offered to the next.
  if (nameInput.dataset.wallet !== wallet) {
    nameInput.value = state.name;
    nameInput.dataset.wallet = wallet;
  } else if (!nameInput.value) nameInput.value = state.name;
  const status = $("#registrar-status");
  status.textContent = "";
  showModal("registrar");
  paintAccountTab(wallet);
  const tabs: [string, string][] = [["#registrar-tab-account", "#registrar-account"], ["#registrar-tab-look", "#registrar-look"]];
  for (const [tabSel, paneSel] of tabs) {
    ($(tabSel) as HTMLButtonElement).onclick = () => {
      for (const [t, pn] of tabs) { $(t).classList.toggle("on", t === tabSel); ($(pn) as HTMLElement).hidden = pn !== paneSel; }
      uiSound("tick");
    };
  }
  // Opened from the top bar: start on the account tab. (Set by the caller when it wants the look tab.)
  if (!openRegistrar.startOnLook) ($("#registrar-tab-account") as HTMLButtonElement).click();
  else ($("#registrar-tab-look") as HTMLButtonElement).click();
  openRegistrar.startOnLook = false;

  const preview = $("#registrar-preview") as HTMLCanvasElement;
  const speciesEl = $("#registrar-species");
  speciesEl.innerHTML = "";
  const speciesBtns = new Map<string, HTMLButtonElement>();
  for (const sp of SPECIES) {
    const btn = document.createElement("button");
    btn.textContent = sp.label;
    btn.onclick = () => {
      if (look.species === sp.id) return;
      look.species = sp.id;
      look.base = sp.bases[0].id;
      // Colours mean different things on each kind; start from its first choices.
      for (const part of PARTS) look[part] = sp.choices[part][0];
      build();
      void render();
    };
    speciesEl.append(btn);
    speciesBtns.set(sp.id, btn);
  }

  const basesEl = $("#registrar-bases");
  const baseCanvases = new Map<number, HTMLCanvasElement>();
  const swatchEls: Record<string, HTMLElement> = {};

  /** Lay out the figures and swatches for the chosen kind. */
  function build() {
    const sp = speciesOf(look.species);
    basesEl.innerHTML = "";
    baseCanvases.clear();
    for (const b of sp.bases) {
      const c = document.createElement("canvas");
      c.title = b.label;
      c.onclick = () => {
        look.base = b.id;
        void render();
      };
      basesEl.append(c);
      baseCanvases.set(b.id, c);
    }
    for (const part of PARTS) {
      $(`#registrar-label-${part}`).textContent = sp.parts[part];
      const el = $(`#registrar-${part}`);
      el.innerHTML = "";
      swatchEls[part] = el;
      for (const hex of sp.choices[part]) {
        const btn = document.createElement("button");
        btn.style.background = hex;
        btn.dataset.hex = hex;
        btn.onclick = () => {
          look[part] = hex;
          void render();
        };
        el.append(btn);
      }
    }
    // The portrait's backdrop: the same for every kind, saved with the look.
    const bd = $("#registrar-backdrop");
    bd.innerHTML = "";
    swatchEls.backdrop = bd;
    for (const hex of BACKDROPS) {
      const btn = document.createElement("button");
      btn.style.background = hex;
      btn.dataset.hex = hex;
      btn.onclick = () => {
        look.backdrop = hex;
        void render();
      };
      bd.append(btn);
    }
  }

  async function render() {
    preview.style.background = look.backdrop ?? DEFAULT_BACKDROP;
    for (const b of $("#registrar-backdrop").querySelectorAll("button")) b.classList.toggle("on", b.dataset.hex === (look.backdrop ?? DEFAULT_BACKDROP));
    for (const [id, btn] of speciesBtns) btn.classList.toggle("on", id === look.species);
    for (const [id, c] of baseCanvases) {
      c.classList.toggle("on", id === look.base);
      try {
        drawPreview(c, await baseImage(look.species, id), { ...look, base: id }, 2);
      } catch {
        c.title = "not drawn yet";
      }
    }
    for (const part of PARTS) {
      swatchEls[part].querySelectorAll<HTMLButtonElement>("button").forEach((b) => b.classList.toggle("on", b.dataset.hex === look[part]));
    }
    try {
      drawPreview(preview, await baseImage(look.species, look.base), look, 3);
    } catch {
      /* base not drawn yet */
    }
  }
  build();
  await render();

  ($("#registrar-save") as HTMLButtonElement).onclick = async () => {
    const btn = $("#registrar-save") as HTMLButtonElement;
    btn.disabled = true;
    status.textContent = "Telling the registrar…";
    try {
      const rec = await api.saveLook(wallet, look, nameInput.value.trim());
      if (state.session?.wallet !== wallet) return; // saved for the wallet it was meant for; someone else is here now
      state.look = rec.look ?? look;
      state.name = rec.name ?? "";
      bus.emit(EV.look);
      void loadSeats(); // if you are running for office, the character at your lectern changes with you
      closeModals();
      toast("Saved. The registrar has you on file.", "ok");
    } catch (e) {
      status.textContent = (e as Error).message;
    } finally {
      btn.disabled = false;
    }
  };
}

/* ---------- the plot: home, yard, and what is put away ---------- */

const HOUSE_BLURB: Record<HouseStyle, string> = { cottage: "the cottage", townhouse: "the townhouse", oddity: "the oddity" };
const YARD_BLURB: Record<YardStyle, [string, string]> = {
  grassy: ["grassy", "dormant grass, light snow, a few soil patches"],
  rocky: ["rocky", "gravel and stone, patchy grass, a few rocks"],
  woodland: ["woodland", "mossy patches, leaf litter, a little wilder at the edges"],
};

function openPlot(first: boolean) {
  if (!state.session) return showModal("signin");
  const wallet = state.session.wallet;
  const rec = copyRecord(cachedPlot(wallet) ?? DEFAULT_RECORD);
  $("#plot-title").textContent = first ? "Welcome to your plot" : "Your plot";
  ($("#plot-done") as HTMLButtonElement).textContent = first ? "Looks good" : "Done";
  showModal("plot");
  wireTabs([["#plot-tab-home", "#plot-pane-home"], ["#plot-tab-things", "#plot-pane-things"]]);

  const commit = () => {
    savePlot(wallet, rec);
    bus.emit(EV.plotChanged);
    paint();
  };

  const houses = $("#plot-houses");
  houses.innerHTML = "";
  for (const h of HOUSES) {
    const fig = document.createElement("figure");
    const img = document.createElement("img");
    img.src = `art/houses/${h}.png`;
    img.alt = HOUSE_BLURB[h];
    fig.append(img, document.createTextNode(HOUSE_BLURB[h]));
    fig.dataset.house = h;
    fig.onclick = () => { rec.house = h; commit(); };
    houses.append(fig);
  }
  const honours = document.querySelector("#plot-honours") as HTMLElement | null;
  if (honours) {
    const everWon = !!(state.history as { everWon?: boolean } | null)?.everWon;
    honours.hidden = !everWon;
    if (everWon) {
      honours.innerHTML = `<h3>honours of office</h3><p class="muted">You won a day while running for office. These are yours to keep, title or no title.</p>
        <p class="muted">${homeOpen(state.history) ? "You have won office in two terms, so your front door is open: walk into your house to go inside." : "Win a day in office in a second term and your front door opens: you will be able to walk into your house."}</p>
        <div class="yards"><button id="plot-grand">${rec.grand ? "✓ " : ""}the Minister's residence<small>the grander version of your house</small></button>
        <button id="plot-regalia">${rec.regalia ? "✓ " : ""}wear the regalia<small>the sash and the ceremonial pumpkin</small></button></div>`;
      (honours.querySelector("#plot-grand") as HTMLButtonElement).onclick = () => { rec.grand = !rec.grand; commit(); };
      (honours.querySelector("#plot-regalia") as HTMLButtonElement).onclick = () => { rec.regalia = !rec.regalia; commit(); bus.emit(EV.look); };
    }
  }
  const yards = $("#plot-yards");
  yards.innerHTML = "";
  for (const y of YARDS) {
    const b = document.createElement("button");
    b.innerHTML = `${YARD_BLURB[y][0]}<small>${YARD_BLURB[y][1]}</small>`;
    b.dataset.yard = y;
    b.onclick = () => { rec.yard = y; commit(); };
    yards.append(b);
  }
  const things = $("#plot-things");
  const paint = () => {
    houses.querySelectorAll("figure").forEach((f) => f.classList.toggle("on", f.dataset.house === rec.house));
    yards.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.yard === rec.yard));
    things.innerHTML = "";
    const drops = earnedDrops(state.history);
    for (const d of drops) {
      const id = d.id;
      const row = document.createElement("div");
      const stored = rec.stored.includes(id);
      const when = d.week != null ? `week ${d.week}` : `day ${(d.cycle ?? 0) + 1}`;
      // A small picture of the thing, so the list can be read at a glance.
      const pic = document.createElement("img");
      pic.alt = "";
      pic.src = d.url ?? artPath(d.key) ?? (d.kind === "sticker" ? "art/items/sticker.png" : "art/items/parcel.png"); // the pile is drawn in the game, so the list shows one sticker
      const name = document.createElement("span");
      name.textContent = d.cycle == null && d.week == null ? d.label : `${when}: ${d.label}`;
      row.append(pic, name);
      // A day's item is named and drawn by that day's policy ("a seven-tiered birdbath fountain"), as it is on the plot itself.
      const who = d.kind === "object" ? personAt(d.politician, { cycle: d.cycle }, state.history) : undefined;
      if (who && d.cycle != null) void promiseOf(who, d.cycle).then((pr) => { name.textContent = `${when}: ${pr.item.label} (from ${who.name})`; if (pr.sprite) pic.src = pr.sprite; }).catch(() => {});
      const b = document.createElement("button");
      b.textContent = stored ? "place" : "put away";
      b.onclick = () => {
        if (stored) rec.stored = rec.stored.filter((x) => x !== id);
        else { rec.stored.push(id); delete rec.placed[id]; }
        commit();
      };
      row.append(b);
      if (!stored && canGrow(id)) {
        // A day's prize, and the ground piece that came with it, can be shown at double size. If it no longer fits where it stands, the yard finds it a free spot.
        const big = rec.big?.includes(id) === true;
        const g = document.createElement("button");
        g.textContent = big ? "smaller" : "bigger";
        g.onclick = () => {
          rec.big = big ? (rec.big ?? []).filter((x) => x !== id) : [...(rec.big ?? []), id];
          const at = rec.placed[id];
          const sized = (x: string) => rectOf(x, rec.placed[x], rec.turned?.includes(x) === true, rec.big?.includes(x) === true);
          if (at && !fitsRect(sized(id), houseRect(rec.houseAt ?? HOUSE_DEFAULT), Object.keys(rec.placed).filter((x) => x !== id).map(sized))) delete rec.placed[id];
          commit();
        };
        row.append(g);
      }
      things.append(row);
    }
    $("#plot-things-note").textContent = drops.length
      ? "Drag anything you have collected around the yard, and your house too. Press R to turn the thing under your pointer, and B to make a prize, or the piece that came with it, bigger or smaller. Press P to put it away, or put things away here, when the lawn gets crowded; nothing is ever lost."
      : "Nothing earned yet. Back someone at a ministry and come back after the day closes.";
  };
  paint();
  ($("#plot-done") as HTMLButtonElement).onclick = () => {
    closeModals();
    if (first && !progress().seen) openIntro();
  };
}

/* ---------- the lessons: addresses, the steps, the door, the receipt ---------- */

/** Copy a politician's W address; anyone can pay it from anywhere, and the town will say what happened. */
export function copyAddress(politician: number) {
  const p = personOf(politician);
  const w = chain.wAddress(politician);
  void navigator.clipboard?.writeText(w).then(
    () => toast(`Copied ${p?.name ?? "their"} address: ${w.slice(0, 6)}…${w.slice(-4)}. It is the Town Hall with the number ${politician} on the end. Pay it from anywhere and the notice board will tell you what the Town Hall made of it.`, "ok"),
    () => toast(w, "")
  );
  uiSound("tick");
}

/** After a gift lands, show what the chain actually recorded, both halves, as the register read them. */
async function openReceipt(hash: string, politician: number) {
  showModal("receipt");
  const body = $("#receipt-body");
  const p = personOf(politician);
  const short = (s: string) => `${s.slice(0, 6)}…${s.slice(-4)}`;
  const link = `<p><a href="${chain.explorer.explorerTx(hash)}" target="_blank">See the transaction on stellar.expert</a></p>`;
  body.innerHTML = `<p class="muted">The register is reading the ledger for transaction ${short(hash)}…</p>${link}`;
  let rec: import("./api").Receipt | null = null;
  for (let i = 0; i < 15 && (!rec || !rec.transfers.length || !rec.donates.length); i++) {
    if (i) await new Promise((r) => setTimeout(r, 2000));
    try {
      if (i % 3 === 0) void api.indexNow().catch(() => {});
      rec = await api.receipt(hash);
    } catch {
      /* keep waiting */
    }
    if (!$("#modal-receipt").classList.contains("open")) return;
  }
  if (!rec || (!rec.transfers.length && !rec.donates.length)) {
    body.innerHTML = `<p>The register has not caught up with that transaction yet. It will be on the notice board within a minute.</p>${link}`;
    return;
  }
  const t = rec.transfers[0], d = rec.donates[0];
  const transferCard = t
    ? `<div class="card"><h4>The XLM token's event: <code>transfer</code></h4>
        <dl>
          <dt>from</dt><dd>${short(t.sender)}</dd>
          <dt>to</dt><dd>${short(chain.TOWN_HALL_ID)} <span class="muted">(the Town Hall, plain C address)</span></dd>
          <dt>amount</dt><dd>${xlm(t.amount)} XLM</dd>
          <dt>to_muxed_id</dt><dd><span class="hi">${t.politician ?? "none"}</span> <span class="muted">(the number from the W address)</span></dd>
        </dl></div>`
    : `<div class="card"><h4>The XLM token's event</h4><p class="muted">Not in the register yet.</p></div>`;
  const donateCard = d
    ? `<div class="card"><h4>The Town Hall's receipt: <code>donate</code></h4>
        <dl>
          <dt>day</dt><dd>${d.cycle + 1}</dd>
          <dt>citizen</dt><dd>${short(d.citizen)}</dd>
          <dt>politician</dt><dd><span class="hi">${d.politician}</span> <span class="muted">(${esc(personOf(d.politician)?.name ?? "?")})</span></dd>
          <dt>ministry</dt><dd>${d.ministry} <span class="muted">(${MINISTRIES[d.ministry]?.name ?? "?"})</span></dd>
          <dt>amount</dt><dd>${xlm(d.amount)} XLM</dd>
        </dl></div>`
    : `<div class="card"><h4>The Town Hall's receipt</h4><p class="muted">No <code>donate</code> receipt in this transaction. The coins went in the treasury, tagged, and the race did not move: that is a payment on the steps.</p></div>`;
  const amount = d?.amount ?? t?.amount;
  const number = t?.politician ?? d?.politician ?? politician;
  const name = esc(p?.name ?? "the politician");
  const budget = xlm(state.cycle ? BigInt(state.cycle.budget) : 100_000_000n);
  const ruled = d
    ? `<p><b>2. The Town Hall checked the rules.</b> It made sure you were within today's ${budget} XLM and hadn't already picked someone else in this ministry. Then it published a receipt: a public record on the chain saying this donation was for ${name}.</p>`
    : "";
  body.innerHTML = `
    <p><b>${amount ? `Your ${xlm(amount)} XLM is` : "Your coins are"} in the Town Hall's chest.</b> Two things just happened:</p>
    <p><b>1. The coins moved.</b> They went into the Town Hall's one balance, tagged with the number <b>${number}</b>. That's ${name}'s number.</p>
    ${ruled}
    <div class="receipt">${transferCard}${donateCard}</div>
    <p>The notice board only counts payments that have a receipt. If you sent coins straight to ${name}'s W address, step 1 would happen without step 2. The testnet XLM would arrive, but it wouldn't count. The town calls those "coins left on the steps".</p>
    ${link}`;
}

openRegistrar.startOnLook = false;

/** The account tab: the wallet's address, balance, this cycle's budget, your champion this week, and the clock. */
function paintAccountTab(wallet: string) {
  $("#acct-address").textContent = wallet;
  ($("#acct-copy") as HTMLButtonElement).onclick = () => {
    void navigator.clipboard?.writeText(wallet).then(() => toast("Copied your wallet address. It is a contract on the chain, and your passkey is its key.", "ok"));
    uiSound("tick");
  };
  const waiting = !state.refreshed || state.reconnecting;
  $("#acct-name").textContent = state.name || (waiting ? "fetching…" : "(no name yet)");
  $("#acct-balance").textContent = waiting ? "fetching…" : `${xlm(state.balance)} XLM`;
  const budget = state.cycle ? BigInt(state.cycle.budget) : 100_000_000n;
  $("#acct-budget").textContent = waiting ? "fetching…" : `${xlm(leftToGive(budget))} of ${xlm(budget)} XLM left to give`;
  // Only the week still running counts: a closed week's champion is history, not "this week".
  const current = (state.history?.weeks ?? []).find((w) => w.status === "open" || w.status === "pending");
  const champ = current?.champion != null ? personOf(current.champion) : null;
  $("#acct-champion").textContent = champ ? `${champ.name} (whoever you give most to this week)` : "nobody yet this week";
  $("#acct-cycle").textContent = $("#topbar-cycle").textContent ?? "";
  const office = (state.history as { seats?: import("./api").SeatView[]; minister?: unknown } | null)?.seats ?? [];
  const held = office.find((s) => s.active);
  const paid = office.filter((s) => s.payout && s.payout.hash !== "none");
  const el = document.querySelector("#acct-office") as HTMLElement | null;
  if (el) {
    el.innerHTML = held
      ? `<p>You are running for office in <b>${MINISTRIES[held.ministry]?.name ?? "a ministry"}</b> this week${(held.wins ?? 0) > 0 ? " and are its <b>Minister</b>" : ""}. Your W address: <span class="addr">${chain.wAddress(held.politician)}</span> <button class="copy" id="acct-copy-seat">copy</button></p>`
      : office.length ? `<p class="muted">You have held office ${office.length} time${office.length === 1 ? "" : "s"}.</p>` : "";
    el.innerHTML += paid.map((s) => `<p class="muted">Week ${s.week}: paid out ${xlm(s.payout!.amount)} XLM to this wallet from your seat's chest. <a href="${chain.explorer.explorerTx(s.payout!.hash)}" target="_blank">receipt</a></p>`).join("");
    const cb = document.querySelector("#acct-copy-seat") as HTMLButtonElement | null;
    if (cb && held) cb.onclick = () => copyAddress(held.politician);
  }
  ($("#acct-explorer") as HTMLAnchorElement).href = chain.explorer.explorerContract(wallet);
}

/* ---------- running for office ---------- */

/** The people's lectern: run for the seat, or, if it is yours, see how the campaign is going. */
async function openRun(ministry: number) {
  if (!state.session) return showModal("signin");
  await loadSeats();
  const m = MINISTRIES[ministry];
  const seat = activeSeat(ministry);
  const mine = seat && seat.wallet === state.session.wallet;
  showModal("run");
  const body = $("#run-body");
  if (seat && !mine) {
    $("#run-title").textContent = "Run for Office";
    body.innerHTML = `<p><b>${esc(titledName(seat))}</b> is running for office in ${m?.name ?? "this ministry"} this week.</p><p>Platform: “${esc(seat.platform)}”</p><p class="muted">Walk to their lectern and press Enter to hear them and give. The lectern opens again when the week closes.</p>`;
    return;
  }
  if (mine) {
    $("#run-title").textContent = "Your campaign";
    const st = await api.standings().catch(() => null);
    const row = st?.ministries[String(ministry)]?.find((x) => x.politician === seat!.politician);
    const pr = await promiseOf(personOf(seat!.politician)!, state.cycle?.cycle ?? 0);
    body.innerHTML = `
      <p>You are running for office in <b>${m?.name}</b> this week${(seat!.wins ?? 0) > 0 ? ", and you are its <b>Minister</b>" : ""}.</p>
      <p>Platform: “${esc(seat!.platform)}”</p>
      <p>Your W address, the Town Hall with the number ${seat!.politician} on the end:<br /><span class="addr">${chain.wAddress(seat!.politician)}</span> <button class="copy" id="run-copy">copy</button></p>
      <p>Today so far: <b>${row ? xlm(row.total) : "0"} XLM</b> from ${row?.backers ?? 0} backer${row?.backers === 1 ? "" : "s"}. You cannot give to yourself.</p>
      <div class="tabs" role="tablist">
        <button id="run-tab-today" class="tab on" role="tab">today's item</button>
        <button id="run-tab-friday" class="tab" role="tab">Friday's landmark</button>
      </div>
      <div id="run-pane-today">
        <p>Today's promise, written from your platform: <b>${esc(pr.item.label)}</b>. “${esc(pr.pitch)}”</p>
        <div class="promise">${pr.sprite ? `<img class="sprite" src="${pr.sprite}" alt="${esc(pr.item.label)}" />` : ""}<p class="muted">${pr.sprite ? "What every backer gets if you win today." : "Item image is being created. Check back soon."}</p></div>
        <p class="muted" style="font-size: 12px">Your backers also get a run of campaign bunting for their yard. If you lose the day, they get an "I Donated" sticker instead.</p>
      </div>
      <div id="run-pane-friday" hidden>
        <p>If your backers make you their champion and you win the general election on Friday, they get <b>${esc(seat!.landmark?.label ?? "a landmark that is still being written")}</b>.</p>
        ${seat!.landmark ? `<div class="promise">${seat!.landmark.sprite ? `<img class="sprite landmark" src="${BASE}${seat!.landmark.sprite}" alt="${esc(seat!.landmark.label)}" />` : ""}<p class="muted">${seat!.landmark.sprite ? esc(seat!.landmark.description) : "Landmark image is being created. Check back soon."}</p></div>` : ""}
      </div>
      <p class="muted">When the week closes, everything given to your number, minus your own, is paid from the Treasury to your wallet by the Town Hall's payout function. The record shows the whole trip: donations tagged with your number, one balance on chain, the split in Edmund's books, a payout to your C address.</p>`;
    ($("#run-copy") as HTMLButtonElement).onclick = () => copyAddress(seat!.politician);
    wireTabs([["#run-tab-today", "#run-pane-today"], ["#run-tab-friday", "#run-pane-friday"]]);
    return;
  }
  $("#run-title").textContent = "Run for Office";
  const myName = state.name?.trim() ?? "";
  const alreadyMine = mySeat();
  body.innerHTML = `
    <p>The Run for Office lectern in <b>${m?.name}</b> is empty this week. Take it and you are a candidate like the other three. You get:</p>
    <ul>
      <li>a number on the Town Hall and a W address of your own</li>
      <li>donations that land in the treasury tagged with your number</li>
      <li>prizes, written from your platform, for every backer who helps you win a day</li>
      <li>a landmark, if your backers make you their champion and you win the general election</li>
    </ul>
    <p class="muted">You cannot give to yourself. At the week's close, everything given to your number is paid out to your wallet.</p>
    ${alreadyMine ? `<p class="err">You are already running for office in ${MINISTRIES[alreadyMine.ministry]?.name} this week. One lectern per citizen.</p>` : ""}
    <p>Your name on the plate: <b>${esc(myName || "(set a name on the character panel first)")}</b></p>
    <p><label for="run-platform">Your platform, one line</label><br /><input id="run-platform" maxlength="140" style="width:100%" placeholder="More benches, fewer geese." /></p>
    <p class="muted">Edmund checks names and lines before printing them. If yours is refused you will be told why and can try another.</p>
    <p><button id="run-go" ${!myName || alreadyMine ? "disabled" : ""}>Run</button> <span id="run-status" class="muted"></span></p>
    <p class="muted">Your passkey signs this. If you have already used it since you checked in, you will not be asked again.</p>`;
  const go = $("#run-go") as HTMLButtonElement;
  go.onclick = async () => {
    const platform = ($("#run-platform") as HTMLInputElement).value.trim();
    const status = $("#run-status");
    if (platform.length < 6) return (status.textContent = "A platform needs a few words.");
    go.disabled = true;
    status.textContent = "Asking Edmund…";
    try {
      const r = await api.claimSeat(state.session!.wallet, ministry, myName, platform);
      await loadSeats();
      closeModals();
      toast(`You are running. The Town Hall's address with the number ${r.seat.politician} on the end is yours for the week.`, "ok");
      uiSound("coin");
      bus.emit(EV.plotChanged);
      bus.emit(EV.seats);
      await refresh();
    } catch (e) {
      status.textContent = (e as Error).message;
      go.disabled = false;
    }
  };
}

/* ---------- the town roll: who else lives here, your stars, and the way to their plots ---------- */

const starsKey = (wallet: string) => `townhall:stars:${wallet}`;
/** Your stars, as last heard from the register (kept on this device so the roll opens without a passkey prompt). */
function cachedStars(wallet: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(starsKey(wallet)) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}
const keepStars = (wallet: string, stars: string[]) => localStorage.setItem(starsKey(wallet), JSON.stringify(stars));

/** "in town now", "today", "yesterday", "5 days ago". */
function lastSeenText(iso: string | null): string {
  if (!iso) return "not seen lately";
  const mins = (Date.now() - Date.parse(iso)) / 60_000;
  if (mins < 10) return "in town now";
  if (mins < 60) return "here within the hour";
  const days = Math.floor(mins / 1440);
  if (days < 1) return "here today";
  return days === 1 ? "here yesterday" : `here ${days} days ago`;
}

async function openRoll() {
  showModal("roll");
  const list = $("#roll-list");
  const note = $("#roll-note");
  const search = $("#roll-search") as HTMLInputElement;
  search.value = "";
  search.oninput = null;
  list.textContent = "Reading the roll…";
  note.textContent = "";
  const me = state.session?.wallet ?? null;
  let stars = new Set(me ? cachedStars(me) : []);
  let citizens: import("./api").RollEntry[] = [];
  try {
    citizens = (await api.roll()).citizens;
  } catch (e) {
    list.textContent = `The roll could not be read: ${(e as Error).message}`;
    return;
  }
  // The register's copy of your stars, when asking will not raise a passkey prompt.
  if (me) {
    void import("./auth").then(async ({ haveToken }) => {
      if (!haveToken(me)) return;
      try {
        const r = await api.stars(me);
        stars = new Set(r.stars);
        keepStars(me, r.stars);
        if ($("#modal-roll").classList.contains("open")) paint();
      } catch {
        /* the device's copy stands */
      }
    });
  }
  const paint = () => {
    list.innerHTML = "";
    if (!citizens.length) {
      list.textContent = "Nobody has checked in with a name yet.";
      return;
    }
    // You first, then your stars, then everyone else; each group most recently seen first (the register's order).
    const rank = (c: import("./api").RollEntry) => (c.wallet === me ? 0 : stars.has(c.wallet) ? 1 : 2);
    // The search box narrows the list by name, or by the start or end of an address.
    const q = search.value.trim().toLowerCase();
    const found = q ? citizens.filter((c) => c.name.toLowerCase().includes(q) || c.wallet.toLowerCase().startsWith(q) || c.wallet.toLowerCase().endsWith(q)) : citizens;
    if (!found.length) {
      list.textContent = `Nobody on the roll matches "${search.value.trim()}".`;
      return;
    }
    const order = [...found].sort((a, b) => rank(a) - rank(b));
    for (const c of order) {
      const mine = c.wallet === me;
      const row = document.createElement("div");
      if (mine) row.className = "me";
      const look = c.look ? normalizeLook(c.look) : defaultLook(c.wallet);
      const portrait = document.createElement("canvas");
      portrait.style.background = look.backdrop ?? DEFAULT_BACKDROP;
      void baseImage(look.species, look.base).then((img) => drawPreview(portrait, img, look, 1)).catch(() => {});
      const who = document.createElement("div");
      who.className = "who";
      const name = document.createElement("b");
      name.textContent = mine ? `${c.name} (you)` : c.name;
      const about = document.createElement("small");
      const office = c.office ? `Running for office in ${MINISTRIES[c.office.ministry]?.name ?? "a ministry"}. ` : "";
      about.textContent = `${office}${mine ? "" : `${lastSeenText(c.lastSeen)[0].toUpperCase()}${lastSeenText(c.lastSeen).slice(1)}. `}${c.wallet.slice(0, 4)}…${c.wallet.slice(-4)}`;
      who.append(name, about);
      row.append(portrait, who);
      if (!mine && me) {
        const star = document.createElement("button");
        const on = stars.has(c.wallet);
        star.className = `star${on ? " on" : ""}`;
        star.textContent = on ? "★" : "☆";
        star.title = on ? "Remove the star" : "Star this citizen to keep them at the top";
        star.setAttribute("aria-pressed", String(on));
        star.onclick = async () => {
          star.disabled = true;
          try {
            const r = await api.stars(me, c.wallet, !on);
            stars = new Set(r.stars);
            keepStars(me, r.stars);
            uiSound("tick");
          } catch (e) {
            note.textContent = `That star was not saved: ${(e as Error).message}`;
          }
          paint();
        };
        row.append(star);
      }
      const visit = document.createElement("button");
      visit.textContent = mine ? "your plot" : "visit plot";
      visit.onclick = () => {
        closeModals();
        bus.emit(EV.visitPlot, { wallet: c.wallet, name: c.name, look });
      };
      row.append(visit);
      list.append(row);
    }
    note.textContent = me ? "Stars are yours alone: nobody is told, and nobody else sees them." : "Sign in to star citizens.";
  };
  search.oninput = paint;
  paint();
}

/* ---------- the tutorial: three villagers, then a walk ---------- */

/**
 * The intro film, shown once to a citizen who has not seen the tutorial: "Play Intro" starts it, and when it ends
 * "Play Tutorial" opens the first page with its video playing. Skipping or closing goes to the first page too.
 * If the film is missing or will not play, the first page opens straight away.
 */
export function openIntro() {
  if (!VIDEOS_ON) return openTutorial(0, { autoplay: false }); // videos are off: straight to the first page, as text
  const video = $("#intro-video") as HTMLVideoElement;
  const stage = video.parentElement as HTMLElement;
  const play = $("#intro-play") as HTMLButtonElement;
  const next = $("#intro-next") as HTMLButtonElement;
  const toTutorial = (autoplay: boolean) => { closeModals(); openTutorial(0, { autoplay }); };
  const skip = $("#intro-skip") as HTMLAnchorElement;
  showModal("intro");
  stage.classList.remove("ended");
  skip.hidden = false;
  play.hidden = false;
  next.hidden = true;
  video.controls = false;
  video.onerror = () => { if ($("#modal-intro").classList.contains("open")) toTutorial(false); };
  video.onplay = () => duckAudio(true);
  video.onpause = () => duckAudio(false);
  video.onended = () => {
    duckAudio(false);
    video.controls = false;
    stage.classList.add("ended");
    next.hidden = false;
    skip.hidden = true;
  };
  video.src = "video/intro.mp4";
  play.onclick = () => {
    const s = audioSettings();
    video.muted = s.muted;
    video.volume = s.volume;
    play.hidden = true;
    video.controls = true;
    void video.play().catch(() => { play.hidden = false; video.controls = false; });
  };
  next.onclick = () => toTutorial(true);
  skip.onclick = (e) => { e.preventDefault(); toTutorial(false); };
  const closeBtn = document.querySelector<HTMLButtonElement>("#modal-intro [data-close]");
  if (closeBtn) closeBtn.onclick = () => toTutorial(false);
}

/** Open the panels at `index`. Next on the last panel starts the tour; skip marks the whole thing done. */
export function openTutorial(index = 0, opts: { fromSignIn?: boolean; fromBoard?: boolean; autoplay?: boolean } = {}) {
  let autoplay = !!opts.autoplay; // only the page it opens on, and only when asked
  // Opened from the welcome panel without a session: when the panels close, bring the welcome panel back.
  const backToSignIn = () => { if (opts.fromSignIn && !state.session) showModal("signin"); };
  let i = Math.max(0, Math.min(PANELS.length - 1, index));
  showModal("tutorial");
  // Opened from the notice board's "tutorial": offer the way back to the board.
  const toBoard = $("#tut-to-board") as HTMLButtonElement;
  toBoard.hidden = !opts.fromBoard;
  toBoard.onclick = () => void openBoard();
  // The page's video, if its file exists: shown above the teller, waiting for the play button, with the text open beneath it
  // (a "Hide the text" link folds it). No file (or one the browser cannot play) leaves the page as text.
  const paintVideo = (panel: (typeof PANELS)[number]) => {
    const video = $("#tut-video") as HTMLVideoElement;
    const wrap = $("#tut-video-wrap") as HTMLElement;
    const read = $("#tut-read") as HTMLDetailsElement;
    const modal = $("#modal-tutorial");
    const show = (on: boolean) => {
      wrap.hidden = !on;
      modal.classList.toggle("has-video", on);
      read.open = true; // the text shows by default; beside a video it can be folded away
    };
    const label = read.querySelector("summary")!;
    read.ontoggle = () => { label.textContent = read.open ? "Hide the text" : "Read this page"; };
    label.textContent = "Hide the text";
    video.pause();
    show(false);
    if (!VIDEOS_ON) { video.removeAttribute("src"); return; }
    video.onloadedmetadata = () => {
      if (PANELS[i] !== panel || !modal.classList.contains("open")) return;
      const s = audioSettings();
      video.muted = s.muted;
      video.volume = s.volume;
      show(true); // it waits for the player to press play, unless they just pressed "Play Tutorial"
      if (autoplay) void video.play().catch(() => {});
      autoplay = false;
    };
    video.onerror = () => { if (PANELS[i] === panel) show(false); };
    video.onplay = () => duckAudio(true);
    video.onpause = video.onended = () => duckAudio(false);
    video.src = panelVideo(panel);
  };
  const paint = () => {
    const panel = PANELS[i];
    // The page's narrator: a finished 48px sprite, drawn as it is at 3x.
    const c = $("#tut-portrait") as HTMLCanvasElement;
    const img = new Image();
    img.onload = () => {
      if (PANELS[i] !== panel) return;
      c.width = img.width * 3;
      c.height = img.height * 3;
      const ctx = c.getContext("2d")!;
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
    };
    const group = (panel as { tellers?: string[] }).tellers;
    if (group?.length === 4) void paintGroup(c, group, () => PANELS[i] === panel);
    else img.src = tellerSprite(panel.teller);
    $("#tut-teller").textContent = (panel as { tellersName?: string }).tellersName ?? panel.tellerName;
    $("#tut-title").textContent = panel.title;
    $("#tut-body").innerHTML = panel.paragraphs.map((t) => `<p>${t}</p>`).join("");
    $("#tut-do").textContent = panel.do;
    paintVideo(panel);
    $("#tut-dots").textContent = PANELS.map((_, k) => (k === i ? "●" : "○")).join(" ");
    ($("#tut-back") as HTMLButtonElement).disabled = i === 0;
    ($("#tut-next") as HTMLButtonElement).textContent = i === PANELS.length - 1 ? "show me around" : "next";
    const p = progress();
    p.panel = i;
    p.seen = true;
    saveTutorialProgress(p);
  };
  ($("#tut-back") as HTMLButtonElement).onclick = () => { if (i > 0) { i--; paint(); uiSound("tick"); } };
  ($("#tut-next") as HTMLButtonElement).onclick = () => {
    if (i < PANELS.length - 1) { i++; paint(); uiSound("tick"); return; }
    closeModals();
    if (!state.session) { backToSignIn(); toast("Sign in and Mateo will show you round.", ""); return; }
    // "Show me around" always shows you around: a tour already finished or skipped starts again from the top.
    if (progress().done) restartTour();
    else startTour();
    const next = currentStop();
    if (next) toast(`The tour has begun. First: ${next.prompt.toLowerCase()}.`, "ok");
  };
  ($("#tut-skip") as HTMLButtonElement).onclick = () => { closeModals(); skipTutorial(); backToSignIn(); toast("Skipped. Ask Midge, Mateo or Tansy in the square any time, or Edmund at his desk in the Town Hall, or press \"tutorial\" on the notice board.", ""); };
  const closeBtn = document.querySelector<HTMLButtonElement>("#modal-tutorial [data-close]");
  if (closeBtn) closeBtn.onclick = () => { closeModals(); backToSignIn(); };
  paint();
}

/**
 * Four tellers in one portrait, like a group photograph: the first and last stand at the back, the middle two in front of them.
 * Each sprite is trimmed to what is drawn in it and shown at 2x, so they fit the same square a single teller fills at 3x.
 */
async function paintGroup(c: HTMLCanvasElement, keys: string[], still: () => boolean) {
  const S = 2;
  const cut = await Promise.all(
    keys.map(async (k) => {
      const img = new Image();
      img.src = tellerSprite(k);
      await img.decode();
      const t = document.createElement("canvas");
      t.width = img.width;
      t.height = img.height;
      const x = t.getContext("2d")!;
      x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, t.width, t.height).data;
      let l = t.width, r = 0, top = t.height, b = 0;
      for (let y = 0; y < t.height; y++) for (let xx = 0; xx < t.width; xx++) if (d[(y * t.width + xx) * 4 + 3] > 0) { l = Math.min(l, xx); r = Math.max(r, xx); top = Math.min(top, y); b = Math.max(b, y); }
      return { img, l, top, w: r - l + 1, h: b - top + 1 };
    })
  );
  if (!still()) return;
  c.width = 144;
  c.height = 144;
  const ctx = c.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, 144, 144);
  const row = (who: typeof cut, gap: number, feet: number) => {
    let x = Math.round((144 - who.reduce((n, f) => n + f.w * S, 0) - gap * (who.length - 1)) / 2);
    for (const f of who) {
      ctx.drawImage(f.img, f.l, f.top, f.w, f.h, x, feet - f.h * S, f.w * S, f.h * S);
      x += f.w * S + gap;
    }
  };
  row([cut[0], cut[3]], 4, 100);
  row([cut[1], cut[2]], 8, 140);
}

/** A teller's line after a tour stop: a card above the prompt bar, dismissed by Enter or click. */
function showTutorialCard(line: string, closing: string | null) {
  $("#tut-card-text").textContent = line;
  const cl = $("#tut-card-closing") as HTMLElement;
  cl.hidden = !closing;
  cl.textContent = closing ?? "";
  ($("#tut-card-skip") as HTMLElement).hidden = !!closing || progress().done;
  ($("#tut-card") as HTMLElement).hidden = false;
  uiSound("tick");
}
function hideTutorialCard() {
  ($("#tut-card") as HTMLElement).hidden = true;
}

/**
 * After signing in: a citizen who has never seen the tutorial gets the panels once (a brand-new citizen
 * gets them after the plot panel instead); anyone else is offered them again with a small welcome-back card.
 */
let tutorialOffered: string | null = null; // the wallet it was offered to, so a second wallet in the same page load is offered it too
export function offerTutorial(wallet: string) {
  if (tutorialOffered === wallet) return;
  tutorialOffered = wallet;
  void fetchPlot(wallet).then((rec) => {
    if (!rec || document.querySelector(".modal.open")) return; // new citizen: the plot panel leads into it
    if (!progress().seen) return openIntro();
    $("#welcome-title").textContent = state.name ? `Welcome back, ${state.name}` : "Welcome back";
    showModal("welcome");
    ($("#welcome-watch") as HTMLButtonElement).onclick = () => openTutorial(0);
    ($("#welcome-skip") as HTMLButtonElement).onclick = () => closeModals();
  }).catch(() => {});
}
