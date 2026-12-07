/**
 * The Town Hall's panels: the conversations at its desks, the Treasury,
 * and the Office of Receipts. Nothing here keeps state or does arithmetic of
 * its own. The balance and the `standings` reply come from the chain, the
 * addresses from the Stellar SDK, the record from the register's index of the
 * ledger's events, and running for office from the same panel the lecterns use.
 */
import { esc } from "./esc";
import { api, type LedgerEntry } from "./api";
import * as chain from "./chain";
import { MINISTRIES, POLITICIANS, ministryOf } from "./content";
import { decodeMuxedContract } from "../../shared/muxed";
import { shopItem } from "../../shared/shop";
import { activeSeat, allSeats, loadSeats, mySeat, personOf, titledName } from "./seats";
import { EV, bus } from "./state";
import { tellerSprite } from "./tutorial";
import { uiSound } from "./game/audio";

type Deps = {
  showModal: (name: string) => void;
  closeModals: () => void;
  toast: (text: string, kind?: string) => void;
  copyAddress: (politician: number) => void;
  openTutorial: (panel: number) => void;
  openReceipt: (hash: string, politician: number) => void;
  openRun: (ministry: number) => void;
};
let ui: Deps;

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const xlm = (stroops: bigint | string | number) => (Number(stroops) / 10_000_000).toLocaleString(undefined, { maximumFractionDigits: 2 });
const short = (s: string) => `${s.slice(0, 6)}…${s.slice(-4)}`;


export function initHall(deps: Deps) {
  ui = deps;
  bus.on(EV.openTalk, (key: string) => openTalk(key));
  bus.on(EV.openTreasury, () => void openTreasury());
  bus.on(EV.openLedger, () => void openLedger());
}

/* ---------- the door, from outside ---------- */

/** The first knock: a word through the hatch, then the doors. After that the square lets you straight in. */
export function openDoor() {
  ui.showModal("door");
  $("#door-body").innerHTML = `
    <p>You knock.</p>
    <p>A little hatch slides open.</p>
    <p>"Yes?"</p>
    <p>"What is this place?"</p>
    <p>"The Town Hall. Treasury, administration, public records, and an assortment of questions we are not qualified to answer."</p>
    <p>"Can I come in?"</p>
    <p>A pause.</p>
    <p>"Well, yes. Obviously. It's a public building."</p>
    <p>The hatch slams shut.</p>
    <p>A moment later, the enormous double doors swing open.</p>
    <p>"Welcome to Town Hall. Please refrain from asking the treasury for political opinions."</p>
    <p><button id="door-enter">Enter Town Hall</button></p>`;
  $("#door-enter").onclick = () => {
    ui.closeModals();
    bus.emit(EV.enterHall);
  };
  $("#door-enter").focus();
}

/* ---------- conversations ---------- */

type Choice = { label: string; go: string | (() => void) };
/** Who sits behind a desk: the name under the portrait and the picture it is drawn from. */
const WHO = {
  edmund: { name: "Edmund Whiskerby", sprite: tellerSprite("edmund") },
  croak: { name: "Barnaby Croak, Returning Officer", sprite: "art/hall/clerk.png" },
} as const;

type Node = {
  who?: keyof typeof WHO; // whose portrait; none for an object
  title: string;
  banner?: [string, string]; // a sign over the desk: big line, small line
  lines: string[] | (() => string[]);
  choices?: Choice[] | (() => Choice[]);
  /** Runs after the node is painted, with the extra area to fill (the live contract reply goes here). */
  after?: (extra: HTMLElement) => void;
};

const BACK: Choice = { label: "Ask something else.", go: "reception" };
const DONE: Choice = { label: "That's all, thank you.", go: () => ui.closeModals() };

const NODES: Record<string, Node> = {
  /* The Department of Unanswerable Questions */
  reception: {
    who: "edmund",
    title: "The Department of Unanswerable Questions",
    lines: ["Edmund Whiskerby looks up from his ledger and marks his place with a claw."],
    choices: [
      { label: "Who's winning the election?", go: "winning" },
      { label: "What does the Town Hall actually do?", go: "does" },
      { label: "Where can I see the donations?", go: "donations" },
      { label: "Never mind.", go: () => ui.closeModals() },
    ],
  },
  winning: {
    who: "edmund",
    title: "Who's winning the election?",
    lines: [
      "Edmund adjusts his spectacles.",
      '"An excellent question."',
      "He reaches beneath the desk and produces an enormous ledger.",
      "He opens it.",
      "He closes it.",
      '"The Town Hall does not know."',
      '"It holds the testnet XLM. It keeps no scoreboard."',
      '"The standings are on the noticeboard outside, along with how they are counted. West of the statue, near the lanterns."',
    ],
    choices: [BACK, DONE],
  },
  does: {
    who: "edmund",
    title: "What does the Town Hall actually do?",
    lines: [
      '"It holds the town\'s testnet XLM."',
      '"When you donate at a politician\'s lectern, the Town Hall checks the rules, accepts your donation, and records who you\'re supporting."',
      '"All of it goes into one chest. It is at the back of the hall, if you would like to see it."',
    ],
    choices: [BACK, DONE],
  },
  donations: {
    who: "edmund",
    title: "Where can I see the donations?",
    lines: [
      '"The Office of Receipts keeps the public record. The noticeboard outside calculates the election standings."',
      "He points across the hall, to the long desk on the east side with the enormous open book.",
    ],
    choices: [BACK, DONE],
  },

  /* The Office of Political Ambition */
  ambition: {
    who: "croak",
    title: "The Office of Political Ambition",
    banner: ["SO YOU THINK YOU CAN GOVERN?", "Qualifications optional. Confidence encouraged."],
    lines: ["Welcome to the Office of Political Ambition.", "Are you here to run for office, complain about someone already in office, or admire the paperwork?"],
    choices: () => {
      const mine = mySeat();
      return [
        ...(mine ? [{ label: "How is my campaign going?", go: () => ui.openRun(mine.ministry) }] : [{ label: "I want to run for office.", go: "ambition-want" }]),
        { label: "How does running for office work?", go: "ambition-how" },
        { label: "I'm just looking.", go: "ambition-looking" },
      ];
    },
  },
  "ambition-want": {
    who: "croak",
    title: "The Office of Political Ambition",
    lines: ["Excellent. The bar for entry is astonishingly low.", "Do you possess any qualifications?"],
    choices: [
      { label: "Yes.", go: "ambition-register" },
      { label: "No.", go: "ambition-register" },
      { label: "I possess tremendous confidence.", go: "ambition-register" },
    ],
  },
  "ambition-register": {
    who: "croak",
    title: "The Office of Political Ambition",
    lines: () => {
      const taken = MINISTRIES.map((m) => activeSeat(m.index)).filter((s) => !!s);
      return [
        "Splendid. That will do.",
        "Each ministry keeps one Run for Office lectern. Choose yours.",
        ...taken.map((s) => `The lectern in the ${MINISTRIES[s!.ministry]?.name} is taken this week by ${titledName(s!)}.`),
        ...(taken.length === MINISTRIES.length ? ["Every lectern is taken this week. They open again when the week closes."] : []),
      ];
    },
    choices: () => [
      ...MINISTRIES.filter((m) => !activeSeat(m.index)).map((m) => ({ label: `Run in the ${m.name}.`, go: () => ui.openRun(m.index) })),
      { label: "On reflection, no.", go: "ambition" },
    ],
  },
  "ambition-how": {
    who: "croak",
    title: "How does running for office work?",
    lines: [
      "You take the Run for Office lectern in one of the three ministries and receive your own numbered W address.",
      "Citizens donate to you at your lectern, the same way they donate to the nine.",
      "Your campaign chest is what has been given to your number this week.",
      "When the week closes, the Town Hall pays it out to your wallet.",
      "Then, presumably, everyone begins arguing about the next election.",
    ],
    choices: [{ label: "Back.", go: "ambition" }, DONE],
  },
  "ambition-looking": {
    who: "croak",
    title: "The Office of Political Ambition",
    lines: ["Of course. Many of our most promising candidates started that way."],
    choices: [DONE],
  },

  /* Things to look at */
  cabinet: { title: "An enormous filing cabinet", lines: ["You open the drawer.", "Inside is a single sheet of paper.", "It says: SEE OTHER DRAWER."], choices: [{ label: "Close the drawer.", go: () => ui.closeModals() }] },
  certificate: { title: "A framed certificate", banner: ["CERTIFICATE OF FINANCIAL RESPONSIBILITY", "Officially certified to possess one balance."], lines: [], choices: [{ label: "Very reassuring.", go: () => ui.closeModals() }] },
  bell: {
    title: "A very large bell",
    lines: ['A small plaque reads: "FOR IMPORTANT ANNOUNCEMENTS ONLY."', "It rings, satisfyingly.", 'A nearby note says: "Protocol 30 is also called Bell. This one is considerably less useful."'],
    choices: [{ label: "Step away from the bell.", go: () => ui.closeModals() }],
  },
  forms: { title: "A pile of rejected forms", lines: ['"Request for separate treasury: Denied."', '"Reason: Already have one."'], choices: [{ label: "Put it back on the pile.", go: () => ui.closeModals() }] },
};

function openTalk(key: string) {
  const node = NODES[key];
  if (!node) return;
  if (key === "ambition") void loadSeats(); // so the lecterns' state is fresh by the time it is asked for
  const fresh = !$("#modal-talk").classList.contains("open");
  if (fresh) ui.showModal("talk");
  else uiSound("tick");
  const wrap = $("#talk-who-wrap");
  wrap.hidden = !node.who;
  if (node.who) {
    $("#talk-who").textContent = WHO[node.who].name;
    const c = $("#talk-portrait") as HTMLCanvasElement;
    const img = new Image();
    img.onload = () => {
      c.width = img.width * 3;
      c.height = img.height * 3;
      const ctx = c.getContext("2d")!;
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
    };
    img.src = WHO[node.who].sprite;
  }
  $("#talk-title").textContent = node.title;
  const lines = typeof node.lines === "function" ? node.lines() : node.lines;
  $("#talk-body").innerHTML = (node.banner ? `<p class="inscription">${esc(node.banner[0])}</p><p class="muted" style="text-align:center;margin-top:-10px">${esc(node.banner[1])}</p>` : "") + lines.map((l) => `<p>${esc(l)}</p>`).join("");
  const extra = $("#talk-extra");
  extra.innerHTML = "";
  node.after?.(extra);
  const choices = typeof node.choices === "function" ? node.choices() : node.choices ?? [DONE];
  const box = $("#talk-choices");
  box.innerHTML = "";
  for (const ch of choices) {
    const b = document.createElement("button");
    b.textContent = ch.label;
    b.onclick = () => (typeof ch.go === "string" ? openTalk(ch.go) : ch.go());
    box.append(b);
  }
  const focusFirst = () => { if ($("#modal-talk").classList.contains("open")) (box.querySelector("button") as HTMLButtonElement | null)?.focus(); };
  if (!fresh) focusFirst();
  else {
    // The Enter that opened this desk is still on its way through the browser: focus a button now and
    // the same keystroke presses it, skipping the opening lines. Wait for the key to come up.
    const go = () => { window.removeEventListener("keyup", go); clearTimeout(timer); focusFirst(); };
    const timer = setTimeout(go, 1000);
    window.addEventListener("keyup", go);
  }
}

/* ---------- the Treasury ---------- */

async function openTreasury() {
  ui.showModal("treasury");
  await loadSeats();
  const c = chain.TOWN_HALL_ID;
  const candidates = allSeats().filter((s) => s.active);
  const face = (id: number) => (POLITICIANS.some((p) => p.id === id) ? `<img src="art/politicians/${id}/south.png" alt="" />` : `<span class="noface">citizen</span>`);
  const body = $("#treasury-body");
  body.innerHTML = `
    <p class="inscription">THE TREASURY</p>
    <p class="muted" style="text-align:center;margin-top:-10px">"Nine addresses. One treasury. Please stop asking for nine treasuries."</p>
    <p><b>What this shows:</b> the Town Hall's one balance, its address, and how each politician's W address is made from it.</p>
    <p><b>Where it comes from:</b> straight from Stellar. This page asks the Town Hall contract for its balance through Stellar RPC, and works out the addresses itself.</p>
    <dl class="account">
      <dt>the Town Hall</dt><dd><span class="addr">${c}</span><button class="copy" id="treasury-copy">copy</button></dd>
      <dt>balance</dt><dd id="treasury-balance">asking the chain…</dd>
    </dl>
    <p>One contract, one address beginning with C, one balance. Every politician's testnet XLM is in this chest.<a href="${chain.explorer.explorerContract(c)}" target="_blank">See the contract on stellar.expert</a></p>
    <h3>The nine addresses</h3>
    <p class="muted">Pick one to see how its address is made.</p>
    <div class="people" id="treasury-people">
      ${POLITICIANS.map((p) => `<button data-id="${p.id}">${face(p.id)}<span>${esc(p.name)}</span><small>${p.id}</small></button>`).join("")}
      ${candidates.map((s) => `<button data-id="${s.politician}">${face(s.politician)}<span>${esc(titledName(s))}</span><small>${s.politician} · running for office</small></button>`).join("")}
    </div>
    <div id="treasury-detail"></div>
    <p>Each W address points to this same contract. The number identifies who a payment is for, but doesn't create a separate balance.</p>
`;
  $("#treasury-copy").onclick = () => {
    void navigator.clipboard?.writeText(c).then(() => ui.toast("Copied the Town Hall's address. One contract, and every politician's W address begins from it.", "ok"));
    uiSound("tick");
  };
  body.querySelectorAll<HTMLButtonElement>("#treasury-people button").forEach((b) => (b.onclick = () => { showAddress(Number(b.dataset.id)); uiSound("tick"); }));
  // The balance is read live; if the chain does not answer, say so rather than show a number.
  try {
    const bal = await chain.townHallBalance();
    $("#treasury-balance").textContent = `${xlm(bal)} XLM`;
  } catch (e) {
    $("#treasury-balance").innerHTML = `<span class="err">unavailable: the chain did not answer (${esc((e as Error).message.slice(0, 120))})</span>`;
  }
}

/** One politician's address, taken apart: the Town Hall's C address, their number, and the W the two make. */
function showAddress(id: number) {
  const p = personOf(id);
  if (!p) return;
  document.querySelectorAll<HTMLButtonElement>("#treasury-people button").forEach((b) => b.classList.toggle("on", Number(b.dataset.id) === id));
  const w = chain.wAddress(id);
  // Decode it again with the SDK rather than trust how it was built: the number is a 64-bit id, kept as a bigint.
  let decoded: { contractId: string; id: bigint } | null = null;
  try { decoded = decodeMuxedContract(w); } catch { /* shown below */ }
  const m = ministryOf(p.ministry);
  $("#treasury-detail").innerHTML = `
    <div class="card">
      <h4>${esc(p.name)}, ${esc(p.title)} <span class="chip" style="background:${m.color};color:${m.ink}">${esc(m.name)}</span></h4>
      <div class="eq">
        <div><small>the Town Hall (C address)</small><code>${chain.TOWN_HALL_ID}</code></div>
        <div class="op">+</div>
        <div><small>${esc(p.name)}'s number</small><code class="hi">${id}</code></div>
        <div class="op">=</div>
        <div><small>${esc(p.name)}'s W address</small><code>${w}</code><button class="copy" id="treasury-copy-w">copy</button></div>
      </div>
      <p class="muted">${decoded
        ? `Taken apart again, that W address gives back contract ${short(decoded.contractId)} and the number ${decoded.id.toString()}. ${decoded.contractId === chain.TOWN_HALL_ID ? "The same Town Hall." : "Not the Town Hall, which should never happen."}`
        : "This address could not be decoded, so the parts are not shown."}
      It has no balance of its own: testnet XLM sent to it lands in the chest above.</p>
    </div>`;
  $("#treasury-copy-w").onclick = () => ui.copyAddress(id);
}

/* ---------- the Office of Receipts ---------- */

const KIND: Record<string, { mark: string; label: string }> = {
  donate: { mark: "●", label: "Lectern donation" },
  steps: { mark: "○", label: "Direct transfer to a W address" },
  plain: { mark: "–", label: "Plain payment, no number" },
};

async function openLedger() {
  ui.showModal("ledger");
  const body = $("#ledger-body");
  const head = `<p class="inscription">OFFICE OF RECEIPTS</p>
    <p class="muted" style="text-align:center;margin-top:-10px">"Everything is recorded. Understanding it is your responsibility."</p>
    <p><b>What this shows:</b> the most recent payments into the Town Hall, one line each. Pick a line to read it.</p>
    <p><b>Where it comes from:</b> the town's register, which checks Stellar for new events every minute and keeps a copy. Each line links to the transaction itself.</p>`;
  body.innerHTML = `${head}<p>Opening the book…</p>`;
  let entries: LedgerEntry[];
  try {
    void api.indexNow().catch(() => {}); // nudge the register to read the latest ledgers; the book shows what it has
    entries = (await api.ledger(40)).entries;
  } catch (e) {
    body.innerHTML += `<p class="err">The book will not open: ${esc((e as Error).message)}</p><p class="muted">The register that reads the ledger is not answering. Nothing is lost; the record is on the chain.</p>`;
    return;
  }
  if (!$("#modal-ledger").classList.contains("open")) return;
  const who = (e: LedgerEntry) => {
    if (e.politician == null) return "nobody";
    const prize = shopItem(e.politician);
    if (prize) return `a prize from day ${prize.cycle + 1}, offered by ${personOf(prize.politician)?.name ?? `number ${prize.politician}`}`;
    return personOf(e.politician)?.name ?? `number ${e.politician} (nobody sits there)`;
  };
  const when = (e: LedgerEntry) => { const d = new Date(e.ledger_closed_at); return isNaN(d.getTime()) ? `ledger ${e.ledger}` : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }); };
  body.innerHTML = `${head}
    <p class="muted">Which of these count toward the election is explained on the notice board, under "how donations are counted".</p>
    ${entries.length ? `<table class="ledger"><thead><tr><th>when</th><th class="num">amount</th><th>number</th><th>for</th><th>what it was</th></tr></thead><tbody>${entries
      .map((e, i) => `<tr data-i="${i}" tabindex="0"><td>${when(e)}</td><td class="num">${xlm(e.amount)} XLM</td><td>${e.politician ?? "none"}</td><td>${esc(who(e))}</td><td>${(KIND[e.kind] ?? { mark: "?" }).mark} ${(KIND[e.kind] ?? { label: e.kind }).label}</td></tr>`)
      .join("")}</tbody></table>` : `<p>The book is empty. Nobody has paid the Town Hall yet, or the register has not read that far.</p>`}
    <div id="ledger-detail"></div>`;
  const pick = (i: number) => {
    const e = entries[i];
    body.querySelectorAll("tr[data-i]").forEach((r) => r.classList.toggle("lead", r.getAttribute("data-i") === String(i)));
    const explain =
      e.kind === "donate"
        ? `<p>Made at a lectern, through the Town Hall's donate function.</p>`
        : e.kind === "steps"
          ? e.politician != null && shopItem(e.politician)
            ? `<p>Sent straight to a W address whose number names a prize from the day before. A whole day's stipend, paid the day after the race, buys that prize. It counts toward no race.</p>`
            : `<p>Sent straight to a W address. The number was on the transfer, and the Town Hall's donate function was not called.</p>`
          : `<p>A plain payment to the Town Hall with no number on it, so it names nobody.</p>`;
    $("#ledger-detail").innerHTML = `
      <div class="card">
        <h4>${(KIND[e.kind] ?? { label: e.kind }).label}</h4>
        ${explain}
        <dl class="account">
          <dt>when</dt><dd>${when(e)} <span class="muted">(ledger ${e.ledger})</span></dd>
          <dt>amount</dt><dd>${xlm(e.amount)} XLM</dd>
          <dt>from</dt><dd><span class="addr">${e.sender}</span></dd>
          <dt>number</dt><dd>${e.politician ?? "none"} <span class="muted">(${esc(who(e))})</span></dd>
          ${e.cycle != null ? `<dt>day</dt><dd>${e.cycle + 1}</dd>` : ""}
          <dt>transaction</dt><dd><span class="addr">${e.tx_hash}</span></dd>
        </dl>
        <p><a href="${chain.explorer.explorerTx(e.tx_hash)}" target="_blank">See it on stellar.expert (testnet)</a> <button id="ledger-receipt" class="copy">read both events</button></p>
      </div>`;
    $("#ledger-receipt").onclick = () => ui.openReceipt(e.tx_hash, e.politician ?? 0);
    $("#ledger-detail").scrollIntoView({ block: "nearest" });
    uiSound("tick");
  };
  body.querySelectorAll<HTMLElement>("tr[data-i]").forEach((r) => {
    r.onclick = () => pick(Number(r.dataset.i));
    r.onkeydown = (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); ev.stopPropagation(); pick(Number(r.dataset.i)); } };
  });
}
