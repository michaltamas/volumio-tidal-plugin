# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- Installation on Volumio 3, which runs Node.js 14. The plugin now falls back to Node's `https` module where the built-in `fetch` is missing, and `package.json` no longer limits it to Volumio 4 and Node.js 20.

## [0.1.0] - 2026-09-11

First public release.

### Added

- Device-code sign-in to Tidal with automatic token refresh, and sign-out.
- Browsing: favourite playlists, albums, tracks and artists, personal mixes, the rows of Tidal's home page with *Show more*, and artist, album, playlist and mix pages.
- Search across artists, albums, playlists and tracks, integrated with Volumio's search.
- Playback through Volumio's queue at up to 24-bit / 192 kHz FLAC, using a local proxy that remuxes Tidal's DASH segments with `ffmpeg -c:a copy`, plus a direct AAC 320 kbps mode.
- Gapless playback between consecutive tracks, next and previous, and seeking backed by a size-limited on-disk cache.
- Settings page covering account, maximum quality, cache size, cache clearing and debug logging.
- English and Slovak translations.
- Unit test suite that runs without a device or a Tidal account, plus an on-device smoke test and a deployment script.

[0.1.0]: https://github.com/michaltamas/volumio-tidal-plugin/releases/tag/v0.1.0
