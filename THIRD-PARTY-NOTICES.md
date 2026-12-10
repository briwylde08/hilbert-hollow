# Third-party notices

This repository's own code, content and art are covered by the Apache License 2.0 in [LICENSE](LICENSE), copyright the Stellar Development Foundation (see [NOTICE](NOTICE)). Nothing third-party is vendored into the repository; the items below are installed or generated, and keep their own terms.

## Libraries

Installed from npm and crates.io at build time, not copied into this repository:

| Package | Used by | License |
|---|---|---|
| [Phaser](https://github.com/phaserjs/phaser) | the game (`app/`) | MIT |
| [@stellar/stellar-sdk](https://github.com/stellar/js-stellar-sdk) | the game and the register (`app/`, `worker/`) | Apache-2.0 |
| [smart-account-kit](https://www.npmjs.com/package/smart-account-kit) | passkey smart wallets (`app/`) | Apache-2.0 |
| [@anthropic-ai/sdk](https://github.com/anthropics/anthropic-sdk-typescript) | writing the daily items and moderating names (`worker/`) | Apache-2.0 |
| [zod](https://github.com/colinhacks/zod) | checking the model's replies (`worker/`) | MIT |
| [soroban-sdk](https://github.com/stellar/rs-soroban-sdk) | the Town Hall contract (`contracts/`) | Apache-2.0 |

Development tools (Vite, TypeScript, Wrangler, tsx and their dependencies) are listed in `package-lock.json` with their own licenses.

## Fonts

None. The game uses the system's own monospace and serif fonts.

## Art, sound, music and video

Made for this project. Pictures were generated with PixelLab, sound effects and music with ElevenLabs, and the tutorial and intro videos were edited in Adobe Premiere Pro with ElevenLabs narration and Runway animation. The narrators (Midge, Edmund, Mateo and Tansy) and Orren Ash are the author's own characters. Each asset's tool, plan, terms and prompt are recorded in [docs/ART-PROVENANCE.md](docs/ART-PROVENANCE.md).

**Music is not covered by the Apache License.** The two music loops, `app/public/audio/music-town.mp3` and `app/public/audio/music-office.mp3`, were made with ElevenLabs Music, whose terms do not allow the tracks to be made available for others to reuse. They are included only so the game can play them. No licence to copy, modify or redistribute them is granted.

The daily items, candidates' landmarks and item sounds are generated while the game runs (model: Claude; pictures: PixelLab; sounds: ElevenLabs). They are not files in this repository. Each one's prompt, tool and date are stored with it in the game's register; the daily item pictures' records are also served at `/api/provenance`.
