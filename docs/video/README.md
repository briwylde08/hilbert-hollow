# Video assets

For Bri's tutorial videos (Premiere + ElevenLabs + Runway). Pixel art: scale with nearest-neighbour, never bilinear.

- `tellers/<name>/1x/<direction>.png` and `4x/`: eight directions, 48px and crisp 192px. Midge, Edmund, Mateo and Tansy are Bri's own characters, drawn by PixelLab from her reference art (the large PNGs beside them); they narrate the videos, tell the tutorial pages in the game and walk the square. Provenance in `docs/ART-PROVENANCE.md`.
- Everything else is under `app/public/art/`: `politicians/<id>/<direction>.png` (coloured), `buildings/`, `square/winter/`, `square/dressing/`, `houses/`, `rooms/`, `friday/`, `ground/`, `items/`, `tiles/`.
- Script: `content/tutorial.json` (six panels, in order). Sounds and music: `app/public/audio/`.
- Licence: ElevenLabs and Runway output is cleared by SDF legal for public use (see `docs/ART-PROVENANCE.md`).

## Putting a finished video in the game

One video per tutorial page. Save each as `app/public/video/tutorial/<page id>.mp4` and it appears on that page the next time it opens; no code or JSON change. The page ids, in order: `history`, `bell`, `two-steps`, `lesson`, `uses`, `and-us`.

- H.264 video with AAC audio, 16:9 (the frame is about 590px wide in the panel, so 1280x720 is plenty).
- The video waits for the player to press play; the page's text shows beneath it, and "Hide the text" folds it away. The game's music and ambience drop to a tenth while it plays, and the video follows the top bar's mute and volume.
- A page with no file shows as text, as before. To point a page at a different file, give it a `"video"` path in `content/tutorial.json`.
