# Tidal plugin for Volumio 4

Browse your Tidal collection, Tidal Home rows and search, and play tracks through Volumio's queue in the highest quality Tidal delivers (FLAC up to 24-bit/192 kHz).

## How it works

- Login uses Tidal's device-code flow: open `link.tidal.com/<code>` and confirm. Tokens are stored in the plugin config (`/data/configuration/music_service/tidal/config.json`).
- Browsing uses the Tidal v1 API (collection, `pages/home`, artist/album/playlist/mix pages, search).
- Playback: for HiRes the plugin asks Tidal for `HI_RES_LOSSLESS`, receives a DASH manifest, and a local proxy (`127.0.0.1:7780`) remuxes the fMP4 FLAC segments with `ffmpeg -c:a copy` into a plain FLAC stream that MPD plays. The same ffmpeg run writes the track to `/data/tidal-cache`; once complete, seeking works because the proxy serves the cached file with `Range` support. In AAC mode MPD plays the CDN URL directly.
- Tidal degrades `LOSSLESS` requests to AAC for this client, so the only quality options are HiRes FLAC and AAC 320.

## Settings

Account (log in / log out), Playback (maximum quality, cache size in MB, clear cache), Diagnostics (debug logging).

## Known limitations

- Seeking in a HiRes track works once the track is fully cached (a few seconds for CD quality, up to ~30 s for 24/192 on a slow link). Until then the position indicator may run ahead of the audio; the seek is applied as soon as the cache is complete.
- Favourites and playlists are read-only; nothing is written back to Tidal.

## Development

```
npm install
npm test                      # unit tests (node --test)
scripts/deploy.sh             # rsync to the device, npm install there, register, volumio vrestart
scripts/deploy.sh --smoke     # ...and run scripts/smoke.js on the device (needs a logged-in plugin)
```

Layout: `index.js` (Volumio controller) and `lib/` (`auth`, `api`, `browse`, `items`, `uris`, `manifest`, `cache`, `proxy`, `player`, `uiconfig`). Design spec: `docs/superpowers/specs/2026-09-10-tidal-plugin-design.md`.

## Notes

This plugin uses Tidal's non-public API with the same client credentials as python-tidal. Tidal may change or revoke it at any time. A Tidal HiFi subscription is required for lossless playback.
