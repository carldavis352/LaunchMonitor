# Settings

Launch Monitor reads two files from its **settings folder**:

- `config.json`: the settings below. Safe to share.
- `.env`: the email password and addresses ([alerts.md](alerts.md)), and the Home Assistant
  webhook ([home-assistant.md](home-assistant.md)). Private.

| How it runs | Settings folder |
| --- | --- |
| Windows installer | `%LOCALAPPDATA%\Launch Monitor` (tray icon → *Open settings folder*) |
| `deploy/linux/install.sh` | `~/.config/launch-monitor` |
| Docker image | `/config` in the container ([docker.md](docker.md)) |
| Release archive, source checkout | the app folder itself |
| Any of them, with `LAUNCH_MONITOR_HOME` set | that folder |

A missing `config.json` means every default. After a change, restart Launch Monitor.

## config.json

```json
{
  "dataDir": "data",
  "port": 8790,
  "bind": ["127.0.0.1"],
  "providers": ["SpaceX", "Blue Origin", "NASA"],
  "cacheTtlMinutes": 60,
  "historyMinYear": 1957,
  "notifications": { "enabled": true, "leadTimesHours": [24, 1], "alertOnNew": true,
                     "alertOnDateSet": true, "checkIntervalMinutes": 15,
                     "appBaseUrl": "http://127.0.0.1:8790" }
}
```

| Setting | Default | What it does |
| --- | --- | --- |
| `dataDir` | `"data"` | The data folder: an absolute path, or relative to the settings folder. |
| `port` | `8790` | The port the app listens on. |
| `bind` | `["127.0.0.1"]` | The addresses it listens on: `127.0.0.1` and/or `"tailscale"`. In the Docker image, `"container"` (set by the image: see [docker.md](docker.md)). The `LAUNCH_MONITOR_BIND` environment variable, comma-separated, replaces it. |
| `providers` | SpaceX, Blue Origin, NASA | Words matched (ignoring case) against the launch provider's and mission agencies' names and abbreviations. `"NASA"` also catches NASA missions on other rockets. Others: `"Rocket Lab"`, `"United Launch Alliance"`, `"Arianespace"`, `"ISRO"`, `"JAXA"`. |
| `cacheTtlMinutes` | `60` | How long Launch Library answers are kept in memory. Lower than about 10 risks the free tier's limit of ~15 requests an hour. |
| `historyMinYear` | `1957` | Past launches before this year are left out. |
| `notifications` | | See [alerts.md](alerts.md). |

## Where your data is kept

Everything Launch Monitor keeps is in the data folder, as plain files you can back up, sync or
edit:

| File | Written by | What it is |
| --- | --- | --- |
| `history/launches.json` | the app | Every past launch it has seen. It only grows, and it is served when Launch Library can't be reached. |
| `people/astronauts.json` | the app | The astronaut records, refreshed weekly. |
| `notification-state.json` | the app | Which alerts were sent. |
| `briefings/`, `vehicles/`, `people/*.md` | you or an AI agent | Briefings and notes ([content-format.md](content-format.md)). |
| `videos.json`, `verify-flags.json` | you or an AI agent | Extra video links, and "check this" flags. |

The data folder can be inside OneDrive, Dropbox or Google Drive: files are written atomically, so
a sync never sees half a file. Run only **one** Launch Monitor against a data folder at a time,
though, or alerts go out twice; other computers can still read and add briefings through the
sync.

## Reach it from your phone (Tailscale)

Launch Monitor has no sign-in, so it never listens on your local network. To open it from your
phone or another computer, use [Tailscale](https://tailscale.com):

```json
{
  "bind": ["127.0.0.1", "tailscale"],
  "notifications": { "appBaseUrl": "tailscale" }
}
```

`"tailscale"` means this computer's Tailscale address (100.x.y.z), found when Launch Monitor
starts, or as soon as Tailscale comes up after it. Open `http://<that address>:8790` from any
device on your tailnet; links in alert emails use it too. Don't use `0.0.0.0` or a LAN address.
