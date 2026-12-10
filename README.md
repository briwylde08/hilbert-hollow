# 🎃 Hilbert Hollow

*Per Cucurbitas ad Astra*

A tiny pixel town, founded by Hilbert (who was killed by a pumpkin 🪦), where nine politicians campaign every single day, citizens hand out 10 testnet XLM in donations, and the winners' promises actually show up on your lawn.

Underneath the hedges and the hot tubs, it's a hands-on lesson in one new Stellar feature: **muxed contract addresses** (CAP-84, Protocol 30 "Bell"). The whole town runs on **one smart contract with one balance**, and every politician is just a number on the end of its address.

🏛️ **Play it:** https://hilberthollow.stellar.buzz (desktop, Stellar **testnet**)

> ⚠️ Testnet only. Test XLM has no value. Nothing here is audited.

---

## 🎮 How to play

### The 60-second version

1. 🔑 **Check in with a passkey.** No extension, no seed phrase. The town makes you a smart wallet and a little character.
2. 💸 **Get 10 testnet XLM a day.** Your allowance resets every day at noon Central.
3. 🚶 **Walk into a ministry** (arrows or WASD), step up to a lectern, and press Enter to hear a politician's pitch.
4. 🎁 **Donate.** If your politician wins the day, their item lands on your plot.
5. 🏡 **Go home** and arrange your loot. The yard is what democracy does to it.

### 🏛️ Three ministries, nine politicians

| Ministry | Politician | Position |
|---|---|---|
| 🌳 **Outdoor Things** | Orren Ash, Dendrologist | "Nature should be free." |
| | Sir Percival Topplewick, Hare of Standing | "Nature should be orderly." |
| | Barbara Barley Bottom, Agricultural Realist | "Nature should be harnessed for GDP." |
| 🔧 **Dubious Improvements** | Councilor CIVIC-3000, Infrastructure Unit | "Mandatory update required." |
| | Ivy Plume, Duchess of More | "It's not clutter, it's character." |
| | Harold P. Docket, Building Inspector | "Everything must be up to code." |
| 🦩 **Nonsense** | Doris Doodad, Curator of the Lawn | "There's no such thing as too much." |
| | Big Tony Torque, Horsepower Advocate | "I measure success in horsepower." |
| | Dr. Astrid Abernathy, Investigator of Phenomena | "Everything can be explained. Eventually." |

Every day each politician promises a brand-new item, written and drawn fresh overnight. Think "a topiary hare consulting a pocket watch" or "a turbocharged hot tub with twin exhaust stacks".

### 📅 Every day: a race in each ministry

- You can back **one politician per ministry per day**. Your first donation in a ministry locks in your pick until the day closes.
- The politician with the most XLM in each ministry **wins the day**.
- 🏆 **Backed the winner?** You get their item **and** a piece of ground in their style (a clipped hedge, a strip of asphalt with skid marks, a path of glowing stones...).
- 🥲 **Backed someone else?** You get an "I Donated" sticker. It's something.

### 🗓️ Every Friday: the general election

- Whoever you gave the most XLM to during the week is your **champion**.
- Each ministry sends its best performer, plus four wildcards with the biggest campaign chests.
- The finalist with the most XLM wins the week. If that's your champion, their **landmark** lands on your plot: a 3-by-3 monument like The Great Elder Tree, The Torqueasaurus, or The Pavilion of Unnecessary Splendor.

### 🎤 Run for office yourself

Every ministry has one empty lectern. Take it and you're a candidate for the week:

- You get **your own number on the Town Hall and your own W address**.
- The town writes a daily item and a landmark from your one-line platform, and draws them.
- Your character stands at the lectern for everyone to see.
- You can't donate to yourself (nice try 😏).
- On Friday at noon, **everything people gave you is paid to your wallet** by the Town Hall.

### 🧭 Places worth a visit

| Place | What it shows | Where it comes from |
|---|---|---|
| 💰 **The Treasury** (back of the Town Hall) | The one balance, and how each W address is built | Straight from the chain |
| 🧾 **Office of Receipts** (Town Hall) | Every individual payment and the number it was sent to | The register's copy of the chain's events |
| 📋 **The notice board** (the square) | Standings, results, the general election | Counted by the register |
| 🐸 **Office of Political Ambition** (Town Hall) | Where you learn about running for office | A frog in a bowler hat |

New in town? Midge, Edmund, Mateo and Tansy narrate a six-page tutorial, and Mateo will walk you around on a tour.

---

## 🧠 How the tech works

### The problem: one account, many people 🤔

An exchange holds funds for thousands of customers but wants one account on the ledger. When a deposit arrives, whose is it?

| Era | Answer | Catch |
|---|---|---|
| 🗒️ The old days | A **memo** on the payment: "this is for customer 420" | Forget the memo, lose the payment |
| 📬 Protocol 13 (CAP-27) | **M addresses**: a G account plus a number, written as one address | Only works for G accounts |
| 🥄 Protocol 23 "Whisk" (CAP-67) | Stellar's token contract accepts M addresses and records the number in the transfer event | Still only G accounts |
| 🔔 Protocol 30 "Bell" (CAP-84) | **W addresses**: a *contract* plus a number | This is the new bit! |

Why did contracts need their own version? Because smart wallets are contracts (their addresses start with `C`), and a contract call can't carry a memo. The network rejects it. With more and more wallets, custodians and apps living in contracts, there was no way to say "this payment is for customer 420" when paying one.

### What a W address is 🧩

```
   C address (the contract)        +   a 64-bit number   =   W address
   CBWTXPFL...KMQ6LS7                  2                     WBWTXPFL...AAAAI27W
   "the Town Hall"                     "Sir Percival"        "Sir Percival at the Town Hall"
```

Three things to know, and the whole game is built to make you feel them:

1. 🏦 **It isn't a separate account.** Pay a W address and the testnet XLM goes into the underlying contract's single balance.
2. 🏷️ **The number is a label.** Stellar's token contract strips it off, credits the contract, and records the number in the transfer event as `to_muxed_id`.
3. 😴 **The receiving contract runs no code.** It doesn't wake up, doesn't check anything, and isn't told what the number means.

So in Hilbert Hollow: nine politicians, nine W addresses, **one contract, one chest.** 💰

### Two ways to pay a politician (and only one counts) ⚖️

This is the heart of the lesson.

```mermaid
flowchart LR
    You(["🧑 Your smart wallet"])
    subgraph Chain["⛓️ Stellar"]
        SAC["🪙 XLM token contract"]
        Hall["🏛️ Town Hall contract<br/>one balance"]
    end
    Register["📒 The register<br/>(reads events)"]

    You -- "1️⃣ donate(you, W, amount)" --> Hall
    Hall -- "checks the rules, then transfers" --> SAC
    You -. "2️⃣ plain transfer to W" .-> SAC
    SAC -- "credits the balance,<br/>emits transfer + to_muxed_id" --> Hall
    Hall -- "emits donate receipt" --> Register
    SAC -- "transfer event" --> Register
```

| | 1️⃣ Donate at the lectern | 2️⃣ Send XLM straight to the W address |
|---|---|---|
| What runs | The Town Hall's `donate` function | Nothing at the Town Hall |
| Rules checked | ✅ Daily budget, one pick per ministry | ❌ None |
| Testnet XLM arrives in the chest | ✅ | ✅ |
| Number recorded by Stellar | ✅ | ✅ |
| Counts toward the election | ✅ | ❌ Not counted |

Same contract. Same balance. Same number in the event. But only one of them is a donation.

### The Town Hall contract 🏛️

One small Soroban contract in Rust (`contracts/town-hall`). The important function:

```rust
pub fn donate(env: Env, citizen: Address, to: MuxedAddress, amount: i128) -> Result<(), Error> {
    citizen.require_auth();

    // The W address must point at *this* contract, and carry a politician's number.
    if to.address() != env.current_contract_address() { return Err(Error::NotTheTownHall); }
    let politician = to.id().ok_or(Error::NoPolitician)?;

    // The rules live here, because a payment to a W address on its own runs no code:
    //   - no more than the daily budget
    //   - one politician per ministry per day, locked in on the first donation
    // ...

    // Move the coins. The token contract strips the number, credits our one
    // balance, and emits `transfer` with `to_muxed_id` = politician.
    token::TokenClient::new(&env, &cfg.token).transfer(&citizen, &to, &amount);

    // A receipt, so anyone reading events can tell a counted donation
    // from a payment sent straight to the W address.
    env.events().publish((symbol_short!("donate"), cycle, citizen), (politician, ministry, amount));
    Ok(())
}
```

The rest of it is short:

| Function | What it does |
|---|---|
| `donate` | Checks the rules, moves the XLM, publishes a receipt |
| `payout` | Admin only: pays a candidate their campaign chest on Friday |
| `balance` | The one balance |
| `standings` | Always fails with `TheTownHallDoesNotKnow` 🤷 |

That last one is a joke with a point. **The contract holds the testnet XLM and keeps no scoreboard.** It never stores a total per politician. If you want to know who's winning, you read the events, just like an exchange reads `to_muxed_id` to credit its customers.

### The register 📒

A Cloudflare Worker with a D1 database (`worker/`). It's the town's bookkeeper:

- 🔎 **Reads the chain** once a minute: token transfers into the Town Hall, and `donate` receipts.
- 🧮 **Matches them up.** A transfer with a receipt is a donation. A transfer with a number but no receipt is an uncounted payment: in the treasury, not in the race. A transfer with no number is just a plain payment.
- 🏁 **Closes each day and each week**, names the winners, and pays candidates on Friday.
- ✍️ **Writes tomorrow's policies** with Claude and has PixelLab draw them, a day ahead.
- ⛽ **Pays everyone's network fees** and hands out the daily 10 testnet XLM.

Nothing on the notice board is stored on chain. It's all recomputed from public events, and the board says so.

### Passkey smart wallets 🔐

Every citizen's wallet is a smart contract controlled by a passkey (via [smart-account-kit](https://github.com/stellar/smart-account-kit)). That's why your address starts with `C`, and it's exactly the kind of wallet that made W addresses necessary.

Because passkeys are tied to a web address, a wallet made at `hilberthollow.stellar.buzz` only works there.

### The clock ⏰

| | |
|---|---|
| A day | Noon to noon Central (18:00 UTC). The contract counts exact 24-hour days. |
| A week | Seven days, closing Friday at noon |
| Budget | 10 testnet XLM per citizen per day, enforced by the contract |

---

## 🗺️ What's in the repo

| Folder | What lives there |
|---|---|
| `contracts/town-hall` | The one contract (Rust, Soroban) and its tests |
| `worker` | The register: indexer, day and week closes, policies, candidates' seats and payouts, sign-in, fee sponsor, stipend |
| `app` | The game: Vite + Phaser 4. The square, three ministries, the Town Hall, your plot, the tutorial |
| `shared/muxed.ts` | W address encoding and decoding, written by hand |
| `content` | The town, the politicians, the tutorial script, what villagers say |
| `docs` | Art provenance, how to run and deploy it |

<details>
<summary>🔒 <b>What guards the town's coins</b></summary>

- The stipend tops a wallet up once per day, and serves at most 100 wallets a day (`STIPEND_MAX_PER_CYCLE`).
- A candidate's payout is marked with its transaction hash before it is sent, so it is paid exactly once.
- Operator-only actions (removing a seat, forcing a close) need the operator's key.
- Anything that costs the town something (fees, the stipend, a model call) is rate limited per caller.

</details>

---

## 📍 On testnet

| | |
|---|---|
| Town Hall contract | `CBWTXPFLL2EBO6JVONLAPJXXSUZDMLUFTS3IBRUOB2AEQ6HTTKMQ6LS7` |
| Network | Stellar testnet |

---

## ⚠️ Disclaimer

Hilbert Hollow is an experimental demonstration that runs on **Stellar Testnet only**. Test XLM has no monetary value, and nothing in the game involves real funds, prizes, or rewards of real value: the items, stickers and landmarks are cosmetic pictures. The software is provided "as is", without warranty of any kind; see the LICENSE and NOTICE files. It has not been audited and is not intended for mainnet or production use.

The hosted game at [hilberthollow.stellar.buzz](https://hilberthollow.stellar.buzz) is operated by the Stellar Development Foundation, under its [terms](https://hilberthollow.stellar.buzz/terms.html) and [privacy notice](https://hilberthollow.stellar.buzz/privacy.html).

---

## 📄 License

[Apache-2.0](./LICENSE) © 2026 Stellar Development Foundation. See [`LICENSE`](./LICENSE) for the terms, [`NOTICE`](./NOTICE) for the copyright and testnet-only notice, and [`THIRD-PARTY-NOTICES.md`](./THIRD-PARTY-NOTICES.md) for libraries and how the art, sound and video were made.

---

Built by Bri. In memory of Hilbert. May we continue to aim higher. 🎃
