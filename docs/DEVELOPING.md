# Developing Hilbert Hollow

## Run it locally

You need Node, the [Stellar CLI](https://developers.stellar.org/docs/tools/cli) with a funded testnet key named `town-operator`, and two terminals.

```sh
npm install

# one time: the local database and the operator's key
npx -w worker wrangler d1 migrations apply hilbert-hollow --local
printf 'TOWN_OPERATOR_SECRET=%s\n' "$(stellar keys secret town-operator)" > worker/.dev.vars

# optional, for freshly written and drawn policies; append to worker/.dev.vars
#   AI_GATEWAY_URL=...  AI_GATEWAY_TOKEN=...   (or ANTHROPIC_API_KEY=...)
#   PIXELLAB_API_KEY=...
# without them the game uses each politician's standing item

# terminal 1: the register
npm run dev -w worker          # http://127.0.0.1:8788
./scripts/dev-cron.sh          # pokes the register once a minute, like the real schedule

# terminal 2: the game
npm run dev -w app             # http://localhost:5173
```

Tests: `npm test -w worker` (counting and money rules, against the real migrations) and `cargo test` in `contracts/town-hall`.

Waiting a whole day for something to close is slow. A fast test town with 10-minute days is still on testnet; its settings are in a comment in `worker/wrangler.jsonc`.


## Deploying

One Cloudflare Worker, `hilbert-hollow`, serves the game's files and the register (under `/api`) from the same address, https://hilberthollow.stellar.buzz. It runs on SDF's "Ecosystem - Stellar" Cloudflare account with a D1 database of the same name. Both are named in `worker/wrangler.jsonc`.

```sh
npm run build -w app
cd worker && npx wrangler deploy
```

- **Secrets.** The Worker needs `TOWN_OPERATOR_SECRET`, `SESSION_SECRET` (at least 32 characters; without it nobody can sign in, and changing it signs everyone out once), `OPERATOR_API_TOKEN` (for operator-only routes), `AI_GATEWAY_URL`, `AI_GATEWAY_TOKEN` and `PIXELLAB_API_KEY`, plus `ELEVENLABS_API_KEY` for item sounds. Set them with `npx wrangler secret put <NAME>`, or send a local `.dev.vars` with a deploy using `--secrets-file`.
- **Database changes.** `npx wrangler d1 migrations apply hilbert-hollow --remote`.
- **The address never changes.** Passkey wallets are tied to it, so a wallet made on one address does not exist on another.
- **Open tabs.** A page left open across a deploy reloads itself the next time it asks for a file that has gone.
- **The schedule.** A cron runs once a minute: it reads the chain, closes days and weeks, pays candidates, and writes the next day's policies. After the very first deploy it can take about ten minutes to start.

## Funding and limits

- The operator account pays every stipend (10 XLM per citizen per day) and every network fee. On testnet, top it up from Friendbot.
- At most 100 stipends are paid per day (`STIPEND_MAX_PER_CYCLE` in `worker/wrangler.jsonc`; the code's default is 500).
- Requests that spend the town's money are limited to 30 a minute per network address (`ratelimits` in `worker/wrangler.jsonc`).

## Starting the town over

The length of a day is fixed when the Town Hall contract is initialised, and the contract cannot be changed afterwards. A full reset is therefore a new contract:

1. Deploy the contract again and call `init` with the same settings and a `cycle_start` on a Friday at 18:00 UTC, so that every seventh day closes on a Friday.
2. Put the new address in `TOWN_HALL` and `CYCLE_START` in `worker/wrangler.jsonc`, and in `TOWN_HALL` in `app/src/config.ts`.
3. Clear the register's history tables (`transfers`, `donate_events`, `results`, `weeks`, `seats`, `policies`, `cursors`) and each citizen's `plot` and `last_stipend_cycle`. Wallets, names and looks can stay.
4. Build and deploy.
