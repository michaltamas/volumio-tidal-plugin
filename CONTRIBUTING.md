# Contributing

Thanks for taking the time to help.

## Reporting a bug

Open an issue with the bug report template and include the plugin version, the Volumio version, your device, and the log. Enable *Debug logging* in the plugin settings first, reproduce the problem, then collect:

```bash
sudo journalctl -u volumio --since '5 min ago' --no-pager | grep -i tidal
```

Strip anything resembling a token or a signed CDN URL before posting.

## Working on the code

```bash
npm install
npm test
```

The unit suite uses Node's built-in test runner and recorded API fixtures under `test/fixtures/`, so it needs neither a player nor a Tidal account. It must stay that way: everything under `lib/` receives its `fetch`, `spawn`, `fs` and clock as parameters precisely so the tests can supply fakes.

To try a change on a real player:

```bash
TIDAL_HOST=volumio@volumio.local scripts/deploy.sh --smoke
```

This copies the working tree to the device, installs dependencies there, restarts Volumio and runs an end-to-end check against your account: browse, search, play a HiRes track, verify the reported sample rate and bit depth, seek.

## House rules

- **Tests first.** A bug fix comes with a test that fails before it and passes after it. A new feature comes with tests for its behaviour.
- **No new runtime dependencies.** Only `kew` and `v-conf` are allowed, because Volumio already ships them. Use Node's built-in `fetch`, `http` and `child_process` instead.
- **Keep Node 14 working.** Volumio 3 runs Node 14.15.4, so code outside `test/` must not use newer syntax or APIs without a fallback, as `lib/fetch.js` does for `fetch`.
- **Keep modules focused.** `index.js` talks to Volumio; everything else lives in a `lib/` module with one clear responsibility.
- **Do not log secrets.** Access tokens, refresh tokens and signed CDN URLs never belong in the log, not even behind the debug switch.
- **Explain the why.** Comments should record the reason for a non-obvious decision, especially where Volumio's or Tidal's behaviour forced it.

## Commit messages

One logical change per commit. Write the subject in the imperative and say what changed and why:

```
player: restart the live stream when seeking to zero

Waiting for the cache made a restart feel broken on long HiRes tracks.
```

## Pull requests

Say what changed, why, and how you tested it. State explicitly whether you ran it on a real device and which Volumio version. CI runs the unit suite on Node 20 and 22 and loads the plugin on Node 14; it must be green.
