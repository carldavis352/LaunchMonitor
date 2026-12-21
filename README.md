# Launch Monitor

Track upcoming and past rocket launches, get an email before each one flies, and keep researched
mission briefings beside the live data.

- **Timeline** of upcoming and past launches for the providers you follow (SpaceX, Blue Origin
  and NASA by default), from [Launch Library 2](https://thespacedevs.com/llapi), with filters by
  provider and rocket, webcasts and recordings.
- **Email alerts** a day and an hour before each launch, when a new launch is scheduled, and when
  a placeholder date ("NET March") becomes a firm one. The alert carries the mission summary.
- **Home Assistant**: sensors for the next launch, and alerts sent to a webhook for your own
  automations ([Home Assistant](docs/home-assistant.md)).
- **Rockets and people**: live specs and track records for every rocket, astronaut records, and
  your own research notes on them.
- **Briefings**: Markdown files that explain what each mission is for, written by you or by an
  AI agent on a schedule ([AI research](docs/ai-research.md)).
- **Your data stays yours**: plain Markdown and JSON in a folder you choose, which can be in
  OneDrive, Dropbox or Google Drive to share it between computers. Past launches build up in an
  archive there, so the app keeps working when the API is unreachable.

It runs on your own computer (Windows installer, Docker, or Node.js on Linux) and listens only
on `127.0.0.1`, or optionally your Tailscale address to reach it from your phone.

![The launch timeline](docs/images/timeline.png)

| A launch with its briefing | A rocket's specs and track record | Dark theme |
| --- | --- | --- |
| ![A launch page with its mission briefing](docs/images/launch.png) | ![A rocket page](docs/images/rocket.png) | ![The timeline in the dark theme](docs/images/timeline-dark.png) |

## Get started

**Windows**: download `launch-monitor-setup-<version>.exe` from the
[latest release](https://github.com/carldavis352/LaunchMonitor/releases/latest) and run it. It
asks where to keep the data, which providers to follow, and (optionally) the Gmail account to
send alerts from. Launch Monitor then waits in the notification area and opens in your browser.

**Docker** (Linux, a Raspberry Pi, a NAS): copy [`compose.yaml`](compose.yaml) and run
`docker compose up -d`, then open http://127.0.0.1:8790. See [docs/docker.md](docs/docker.md).

**Linux**: install [Node.js](https://nodejs.org) 24 or newer, download
`launch-monitor-v<version>.tar.gz`, unpack it, and run `./start.sh`. Open http://127.0.0.1:8790.

**From source**:

```sh
git clone https://github.com/carldavis352/LaunchMonitor.git
cd LaunchMonitor
npm install && npm run build
npm start                    # http://127.0.0.1:8790
```

To keep it running (alerts only go out while it runs), see [docs/install.md](docs/install.md).

## Documentation

- [Install and run it](docs/install.md): Windows, Linux, as a service, updating.
- [Docker](docs/docker.md): run the image with Compose, settings, updating.
- [Email alerts](docs/alerts.md): set up Gmail, choose when alerts go out, test them.
- [Home Assistant](docs/home-assistant.md): sensors for the next launch, alerts to a webhook.
- [Settings](docs/configuration.md): every option in `config.json`, where your data is kept,
  reaching it over Tailscale.
- [Briefings and notes](docs/content-format.md): the files in the data folder and their format.
- [AI research](docs/ai-research.md): have an AI agent write briefings on a schedule.
- [Releasing](docs/releasing.md): how versions and releases are made.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security problems: [SECURITY.md](SECURITY.md).

Launch data is from [The Space Devs](https://thespacedevs.com)' Launch Library 2 (free tier, about
15 requests an hour; Launch Monitor stays well inside it). MIT licence.
