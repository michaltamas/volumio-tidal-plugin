# Security policy

## Reporting a vulnerability

Please do not open a public issue for a security problem. Use GitHub's [private vulnerability reporting](https://github.com/michaltamas/volumio-tidal-plugin/security/advisories/new) instead, or contact the maintainer directly. You will get an acknowledgement as soon as possible, and a fix or an explanation once the report has been assessed.

## What this plugin stores

Your Tidal access and refresh tokens are written to the plugin's configuration file on the player:

```
/data/configuration/music_service/tidal/config.json
```

The file is owned by the `volumio` user, as with every other Volumio plugin. Anyone with shell access to the player, or with access to a Volumio backup that includes `/data`, can read those tokens and use them against your Tidal account. Log out from the plugin settings before handing the device to someone else, and treat backups accordingly.

Cached audio is stored unencrypted in `/data/tidal-cache` and is evicted automatically once the configured size limit is reached.

## What it exposes on the network

The plugin's proxy binds to `127.0.0.1` only, so it is not reachable from the local network. It serves nothing but the currently resolvable Tidal track streams and requires no authentication, which is safe precisely because it is loopback-only. Do not expose port 7780 through a reverse proxy or a port forward.

## Logging

Tokens and signed CDN URLs are never written to the log, including with *Debug logging* enabled. If you find any in your log, that is a bug worth reporting.
