# Hilbert Hollow content

`politicians.json` is the single source of the town's writing. Gameplay never reads anything from it except `id` and `ministry`, so every other field can be rewritten freely.

## `town`
Name, motto (Latin, shown without translation), founder story, memorial plaque lines (exact wording), statue and crest art direction, and the tone note for anyone writing in the politicians' voices.

## `ministries[]`
`index` is the ministry's number range on the Town Hall contract (`index * 100 + 1 …`). `name`, `short`, `color` and `ink` (text colour on that counter) are presentation. `governs` and `philosophies` are the brief for the prize generator and the pitch writer.

## `politicians[]`
| field | used by |
|---|---|
| `id`, `ministry` | the contract, the indexer, the app. Fixed once assigned. |
| `name`, `title`, `quote` | podium, donate panel, notice board, plot labels |
| `pitches[]` | today's pitch, rotated by cycle number (`pitchFor` in `app/src/content.ts`) until the model-written pitch generator exists |
| `type`, `personality`, `voice[]`, `opposes[]`, `runningJoke`, `wants` | the voice brief for generated pitches and reactions; also what an artist reads |
| `categories[]` | what the per-policy prize generator may draw from. Not a fixed inventory. |
| `fridayPrize` | the proposed general-election prize (art not final) |
| `visual`, `reference` | sprite direction; `reference` links prior lore to respect |
| `item` | the placeholder prize sprite for today's pitch: a coloured shape drawn at runtime. Replaced by generated prizes later. |

## Rules for writing
- Each ministry's three must want incompatible things; comedy comes from conviction, not random jokes.
- Politicians do not acknowledge they are in a game.
- Satire targets are fictional. No real organisations or functions.
- The motto is never translated in the game. The memorial plaque wording does not change.
