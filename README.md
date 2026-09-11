# Tidal for Volumio

[![CI](https://github.com/michaltamas/volumio-tidal-plugin/actions/workflows/ci.yml/badge.svg)](https://github.com/michaltamas/volumio-tidal-plugin/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

A music service plugin that adds **Tidal** to [Volumio](https://volumio.com) as a first-class source: browse your collection, search the catalogue, and play tracks through the normal Volumio queue in the best quality Tidal serves, up to **24-bit / 192 kHz FLAC**.

It needs no Volumio subscription and no companion app. Everything runs on the player itself.

---

## Table of contents

- [What it does](#what-it-does)
- [Requirements](#requirements)
- [Installation](#installation)
- [Signing in](#signing-in)
- [Settings](#settings)
- [How it works](#how-it-works)
- [Audio quality](#audio-quality)
- [Seeking and the disk cache](#seeking-and-the-disk-cache)
- [Development](#development)
- [Troubleshooting](#troubleshooting)
- [Known limitations](#known-limitations)
- [Uninstalling](#uninstalling)
- [Contributing](#contributing)
- [Disclaimer](#disclaimer)
- [License](#license)

---

## What it does

Once installed and signed in, **Tidal** appears under Volumio's music sources.

- **My collection** — favourite playlists, albums, tracks and artists, plus your personal Tidal mixes.
- **Discovery** — the rows Tidal puts on its own home page (editorial playlists, new albums, new tracks, mixes), each with a *Show more* entry.
- **Search** — artists, albums, playlists and tracks, listed alongside results from your other sources.
- **Detail pages** — artist pages with top tracks, albums, EPs and singles and similar artists; album, playlist and mix pages.
- **Playback** — plays through Volumio's queue, so the play queue, favourites, random, repeat, multiroom and the remote control all behave as they do for local files.
- **Gapless playback** between consecutive tracks of an album.
- **Seeking** inside a track, including HiRes FLAC.
- **Correct format reporting** — the now-playing screen shows the real sample rate and bit depth reported by MPD, not a guess.

The plugin is read-only towards Tidal: it never modifies your favourites or playlists.

## Requirements

| | |
|---|---|
| Player | Volumio 3.x or 4.x. Developed and tested on Volumio OS 4 (Debian bookworm, Node.js 20) |
| Hardware | Any Volumio-supported device: Raspberry Pi, x86, and so on |
| Subscription | A Tidal subscription. **HiFi or higher is required for lossless / HiRes**; on lower tiers playback falls back to AAC |
| Disk space | Free space for the track cache, 1 GB by default and configurable from 256 MB upwards |
| Tools | `ffmpeg`, installed automatically during plugin installation if missing |
| Network | Outbound HTTPS to `auth.tidal.com`, `api.tidal.com` and Tidal's CDN hosts |

## Installation

The plugin is not in the official Volumio plugin store. Install it from source directly on the player.

### On the device (recommended)

Connect to your player over SSH ([how to enable SSH in Volumio](https://developers.volumio.com/Device/ssh)) and run:

```bash
git clone https://github.com/michaltamas/volumio-tidal-plugin.git
cd volumio-tidal-plugin
volumio plugin install
```

The helper warns that this is a manual installation and asks for confirmation; answer `y`. It packages the folder, installs the dependencies, runs `install.sh` (which checks for `ffmpeg` and creates the cache directory) and registers the plugin with Volumio.

When it finishes, open the Volumio web interface and go to **Settings → Plugins → Installed plugins**. *Tidal* is listed there and enabled.

### From a workstation (for development)

If you work on the code on another machine, use the deploy script instead. It copies the working tree to the player, installs the dependencies there and restarts Volumio:

```bash
git clone https://github.com/michaltamas/volumio-tidal-plugin.git
cd volumio-tidal-plugin
npm install
TIDAL_HOST=volumio@volumio.local scripts/deploy.sh
```

The script needs key-based SSH access to the player. `TIDAL_HOST` defaults to `volumio@volumio.local`.

### Updating

```bash
cd volumio-tidal-plugin
git pull
volumio plugin install     # on the device
# or, from a workstation:
scripts/deploy.sh
```

Your login and settings survive an update; they live in `/data/configuration/music_service/tidal/config.json`, outside the plugin folder.

## Signing in

1. Open **Settings → Plugins → Installed plugins → Tidal → Settings**.
2. Press **Log in**. The page refreshes and shows a five-character code together with a link.
3. Open that link (`https://link.tidal.com/XXXXX`) on any device, sign in to Tidal and confirm the code.
4. Within a few seconds the plugin reports *Logged in as …*, and **Tidal** appears under Volumio's sources.

The code is valid for five minutes. If it expires, press **Log in** again.

This is the same device-authorisation flow used by Tidal's TV and car applications, so no password is ever typed into Volumio. The plugin stores the resulting tokens on the player and refreshes them automatically. **Log out** clears them and removes the source.

## Settings

**Account** — sign in, sign out, and the account currently in use with its subscription tier.

**Playback**

| Setting | Meaning |
|---|---|
| Maximum quality | *HiRes FLAC* (default) requests the best FLAC available for each track, 16-bit or 24-bit up to 192 kHz. *AAC 320 kbps* plays Tidal's lossy stream directly and skips the transcoding proxy entirely. |
| Cache size (MB) | How much disk the finished-track cache may use, 1024 MB by default, minimum 256 MB. Oldest tracks are evicted first. |
| Clear cache | Deletes cached tracks immediately, except the one playing. |

**Diagnostics** — *Debug logging* adds verbose plugin and `ffmpeg` messages to the Volumio log. Leave it off unless you are chasing a problem.

## How it works

Volumio plays audio through MPD, and MPD cannot read Tidal's HiRes streams: they are delivered as MPEG-DASH manifests pointing at fragmented-MP4 FLAC segments. The plugin bridges that gap locally.

```
Volumio UI ──socket.io──▶ Volumio core ──▶ Tidal plugin
                                             ├─ auth      device-code login, token refresh
                                             ├─ api       Tidal v1 client, caching, paging, retries
                                             ├─ browse    collection, home rows, artist/album/playlist/mix, search
                                             ├─ manifest  playback info → direct URL or HLS playlist
                                             ├─ proxy     http://127.0.0.1:7780
                                             │    ├─ cached track  → served with Content-Length + Range
                                             │    └─ cache miss    → ffmpeg -c:a copy → chunked FLAC, cache filled in parallel
                                             ├─ cache     /data/tidal-cache, size-limited, least-recently-used eviction
                                             └─ player    MPD command sequences (play, prefetch, seek, next, previous)

MPD ◀── plays http://127.0.0.1:7780/tidal/<track id>.flac  (or Tidal's CDN URL in AAC mode)
MPD state ──▶ Volumio core ──▶ now playing
```

When a track starts:

1. The plugin asks Tidal for playback information at the configured quality.
2. For HiRes, Tidal answers with a DASH manifest. The plugin turns it into an HLS playlist and hands MPD a local URL.
3. The proxy spawns `ffmpeg -c:a copy`, which **remuxes** the segments into a plain FLAC stream. No decoding, no re-encoding, no quality loss, and almost no CPU. Audio starts within about a second.
4. The same `ffmpeg` run writes the complete track into the cache, so a replay or a seek is served straight from disk.
5. For AAC, there is no manifest to unpack: MPD gets Tidal's CDN URL directly and the proxy stays out of the way.

Because playback runs through MPD, the sample rate and bit depth shown in the Volumio interface are the ones MPD actually decoded.

## Audio quality

| Setting | What Tidal returns | What MPD plays |
|---|---|---|
| HiRes FLAC | DASH manifest, FLAC 16-bit or 24-bit, 44.1 to 192 kHz | Lossless FLAC, remuxed locally |
| AAC 320 kbps | Direct URL to an MP4/AAC stream | The CDN stream, untouched |

There is deliberately no plain *Lossless (CD)* option. Tidal's API downgrades a `LOSSLESS` request from this client to AAC, while a `HI_RES_LOSSLESS` request returns the best FLAC a track actually has, which for a CD-quality release is 16-bit / 44.1 kHz. Asking for HiRes is therefore the correct way to get CD quality as well.

The quality you receive still depends on your subscription and on the track. A HiFi tier serves lossless; lower tiers get AAC regardless of the setting.

## Seeking and the disk cache

A live remuxed stream has no known length, so MPD cannot seek in it. The plugin solves this with the cache:

- While a track plays, the full FLAC is written to `/data/tidal-cache` in the background.
- Seeking backwards to the very beginning restarts the live stream immediately.
- Any other seek waits for the cached file to be complete, then reloads the track from disk and jumps to the requested position. Typically this is a few seconds for CD quality and up to about 30 seconds for 24-bit / 192 kHz on a slow connection. Playback continues while the plugin waits.
- Cached tracks are reused on the next play and evicted oldest-first once the configured size limit is reached.

A 24-bit / 192 kHz track occupies roughly 100 to 250 MB, so raise the cache limit if you mostly listen to HiRes material.

## Development

```bash
git clone https://github.com/michaltamas/volumio-tidal-plugin.git
cd volumio-tidal-plugin
npm install
npm test                       # unit tests, Node's built-in test runner, no device needed
scripts/deploy.sh              # copy to the player, install dependencies, restart Volumio
scripts/deploy.sh --smoke      # ...and run an end-to-end check on the player
```

### Layout

| Path | Responsibility |
|---|---|
| `index.js` | The Volumio controller: lifecycle, settings UI, login flow, delegation |
| `lib/auth.js` | Device-code login, token storage and refresh |
| `lib/api.js` | Tidal API client: authentication, response cache, paging, 401 and 429 handling |
| `lib/browse.js` | Browse tree, search, queue expansion, *go to artist/album* |
| `lib/items.js` | Tidal objects mapped to Volumio list and queue items |
| `lib/uris.js` | The `tidal:…` URI scheme, parsing and building |
| `lib/manifest.js` | Playback info to a direct URL or an HLS playlist |
| `lib/cache.js` | Size-limited track cache on disk |
| `lib/proxy.js` | Local HTTP server, range requests and the `ffmpeg` remux |
| `lib/player.js` | MPD command sequences for play, prefetch, seek, next and previous |
| `lib/uiconfig.js` | Fills the settings page from the current plugin state |
| `test/` | Unit tests and recorded API fixtures |
| `scripts/` | Deployment and on-device integration checks |

Everything under `lib/` takes its `fetch`, `spawn`, `fs` and clock as parameters, so the whole plugin is testable without a player or a Tidal account. The only runtime dependencies are `kew` and `v-conf`, both of which Volumio already ships.

### Testing

`npm test` runs the unit suite against recorded fixtures. `scripts/smoke.js`, invoked by `scripts/deploy.sh --smoke`, runs on the player against a live account: it browses the root, searches, plays a HiRes track, verifies the reported format and seeks.

## Troubleshooting

| Symptom | What to check |
|---|---|
| Tidal is missing from the sources | The plugin is only listed once a login succeeded. Open its settings and check the account section. |
| *Tidal access was revoked* | The refresh token is no longer valid, usually because the device was removed from the Tidal account. Log in again. |
| Playback starts and immediately skips | The track is unavailable in your country or not streamable. The toast message carries Tidal's own explanation. |
| No sound, no error | Check that `ffmpeg` exists on the player (`which ffmpeg`) and that nothing else occupies port 7780 (`ss -ltnp \| grep 7780`). |
| Seeking says *the track is still downloading* | The cache has not finished yet. Wait a moment and try again; a slow connection with a 24/192 track is the usual cause. |
| Anything else | Enable *Debug logging* and read the log: `sudo journalctl -u volumio -f \| grep -i tidal` |

## Known limitations

- Seeking in a HiRes track only becomes available once that track is fully cached.
- Favourites and playlists are read-only; nothing is written back to Tidal.
- Videos, lyrics and Tidal Connect (casting from the Tidal app) are out of scope.
- The plugin uses Tidal's non-public API. Tidal can change or restrict it at any time, which would require an update here.

## Uninstalling

Remove the plugin from **Settings → Plugins → Installed plugins**. This runs `uninstall.sh`, which deletes the cache directory. The saved login is removed with the plugin's configuration.

## Contributing

Bug reports and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first: it covers the test suite, the deployment loop against a real player, and what a useful bug report contains.

## Disclaimer

This is an independent, unofficial project. It is not affiliated with, endorsed by, or supported by Tidal or Volumio.

It talks to Tidal's non-public API using the same client identifiers as other open-source Tidal libraries, in the same way Tidal's own device applications do. You need your own valid Tidal subscription, and you are responsible for using the plugin in line with Tidal's terms of service. Nothing here circumvents digital rights management, and no audio is downloaded for permanent storage: the cache exists so that seeking works and is evicted automatically.

## License

[MIT](LICENSE) © Michal Tamas
