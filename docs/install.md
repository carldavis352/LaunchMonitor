# Install and run Launch Monitor

Launch Monitor sends alerts only while it is running, so put it on a computer that is on when
launches happen: your everyday PC (it starts at sign-in), or an always-on machine such as a
Raspberry Pi or a small cloud server. **Run only one copy against a data folder**, or you get
every alert twice.

For Docker, see [docker.md](docker.md).

## Windows (installer)

1. Download `launch-monitor-setup-<version>.exe` from the
   [latest release](https://github.com/carldavis352/LaunchMonitor/releases/latest). It is not
   code-signed, so Windows SmartScreen may warn: choose **More info → Run anyway**. You can check
   the file against the release's `SHA256SUMS`, or with
   `gh attestation verify <file> --repo carldavis352/LaunchMonitor`.
2. Run it. It installs for your account only and needs no administrator. It asks:
   - **where to keep launch data**: the default is `%LOCALAPPDATA%\Launch Monitor\data`; choose a
     folder in OneDrive, Dropbox or Google Drive to keep it on your other computers too;
   - **which providers to follow**;
   - **email alerts** (optional): see [alerts.md](alerts.md) for the Gmail app password.
3. Keep **Start Launch Monitor when I sign in** ticked, so alerts keep coming.

Launch Monitor then sits in the notification area (the rocket icon). Click it to open the app;
right-click it for:

| Menu item | What it does |
| --- | --- |
| Open Launch Monitor | Opens http://127.0.0.1:8790 in your browser. |
| Open data folder | Briefings, notes and the launch archive. |
| Open settings folder | `config.json` and `.env` (your email settings). |
| Send a test email | Checks your alert settings. |
| Restart the server | After you change `config.json` or `.env`. |
| Show log | What the server has printed. |

Settings live in `%LOCALAPPDATA%\Launch Monitor`. **Updating**: run the newer installer; your
settings and data are kept. **Uninstalling** (Settings → Apps) removes the program and keeps
your settings and data.

Without questions: `launch-monitor-setup-<version>.exe /SILENT /DATADIR="D:\Launches"`.

## Linux (release archive)

1. Install [Node.js](https://nodejs.org) 24 or newer.
2. Download `launch-monitor-v<version>.tar.gz` and unpack it:
   `tar -xzf launch-monitor-v<version>.tar.gz`.
3. Optionally copy `config.example.json` to `config.json` and `.env.example` to `.env` in the
   unpacked folder and edit them ([configuration.md](configuration.md), [alerts.md](alerts.md)).
   With no `config.json` the defaults are used and data goes in `data/` beside the app.
4. Run `./start.sh` and open http://127.0.0.1:8790.

Set `LAUNCH_MONITOR_HOME=/some/folder` to keep `config.json` and `.env` outside the app folder,
so a newer version can be unpacked beside it.

## Keep it running on Linux (systemd)

From a source checkout (Debian, Ubuntu, Raspberry Pi OS and other systemd systems):

```sh
git clone https://github.com/carldavis352/LaunchMonitor.git
cd LaunchMonitor
deploy/linux/install.sh
```

It builds the app and installs a `launch-monitor` service that starts at boot and restarts if it
stops, running as you. Settings go in `~/.config/launch-monitor` (`config.json`, `.env`), data in
`~/.config/launch-monitor/data` unless you set `dataDir`.

```sh
journalctl -u launch-monitor -f          # the log
sudo systemctl restart launch-monitor    # after changing settings
git pull && deploy/linux/install.sh      # update
deploy/linux/install.sh --uninstall      # remove the service (keeps settings and data)
```

A Raspberry Pi 4 is plenty: the server idles at about 100 MB and wakes every 15 minutes.

## Keep it running on Windows without signing in (service)

The installer's tray program runs while you are signed in. To run Launch Monitor from boot as a
Windows service instead, from a source checkout, in an **elevated** PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\windows\install-service.ps1
```

The service runs as your own Windows account (it asks for the password, which Windows keeps) and
uses the same settings folder, `%LOCALAPPDATA%\Launch Monitor`. Don't also start the tray
program: only one copy can use port 8790. Remove it with `-Uninstall`.

## Development

```sh
npm install
npm run dev            # API on http://127.0.0.1:8791, settings and data in data/dev
npm start -w client    # web app with live reload on http://127.0.0.1:4300
npm test
```
