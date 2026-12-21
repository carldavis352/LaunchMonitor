# Run Launch Monitor in Docker

Each release publishes an image for `linux/amd64` and `linux/arm64` (a Raspberry Pi 4 or 5 with a
64-bit OS):

```text
ghcr.io/carldavis352/launch-monitor:latest     the newest release
ghcr.io/carldavis352/launch-monitor:1          the newest 1.x.y
ghcr.io/carldavis352/launch-monitor:1.2.3      exactly that version
```

To connect it to Home Assistant, see [home-assistant.md](home-assistant.md).

## Start it with Compose

Copy [`compose.yaml`](../compose.yaml) into a folder of its own, then:

```sh
docker compose up -d
```

Open http://127.0.0.1:8790. With no `config.json`, it follows SpaceX, Blue Origin and NASA,
keeps its data in the volume, and sends no email until you add a `.env` (below).

Or without Compose:

```sh
docker run -d --name launch-monitor --restart unless-stopped \
  -p 127.0.0.1:8790:8790 -v launch-monitor:/config -e TZ=Etc/UTC \
  ghcr.io/carldavis352/launch-monitor:latest
```

Always publish the port with an address in front of it (`127.0.0.1:8790:8790`). A bare
`8790:8790` publishes it on every address the machine has, the local network included, and
Launch Monitor has no sign-in.

## Settings and data

Everything lives in the `/config` volume:

```text
/config/config.json   settings (optional: every setting has a default)
/config/.env          email and Home Assistant secrets (optional)
/config/data/         briefings, notes, the launch and astronaut archives, the alert state
```

The app runs as the `node` user (uid 1000) in the container. To edit the files, copy them in and
out:

```sh
docker compose cp config.json launch-monitor:/config/config.json
docker compose cp .env launch-monitor:/config/.env
docker compose restart
```

Or keep them in a folder on the host: replace `launch-monitor:/config` in `compose.yaml` with a
path such as `./config:/config`, create the folder first, and give it to uid 1000
(`sudo chown -R 1000:1000 config`). Start from [`config.example.json`](../config.example.json)
and [`.env.example`](../.env.example). [configuration.md](configuration.md) describes every
setting; in the container, leave out `bind` and `port` (the image sets them, see below).

To keep the data folder somewhere else, such as a synced folder, mount it and point `dataDir` at
it:

```yaml
    volumes:
      - launch-monitor:/config
      - /srv/launch-data:/data
```

```json
{ "dataDir": "/data" }
```

### Time zone

Alert emails show launch times in the container's time zone. Set `TZ` in `compose.yaml` to
yours, for example `America/Chicago` or `Europe/Berlin`.

### Links in emails

Links in alert emails go to `notifications.appBaseUrl`, which is `http://127.0.0.1:8790` by
default: right on the machine running Docker. To open them from your phone, see the next section.

## Reach it from your other devices

Use [Tailscale](https://tailscale.com) on the machine running Docker, and publish the port on its
Tailscale address as well as on loopback:

```yaml
    ports:
      - "127.0.0.1:8790:8790"
      - "100.64.0.10:8790:8790"   # this machine's Tailscale address: tailscale ip -4
```

and in `config.json`:

```json
{ "notifications": { "appBaseUrl": "http://100.64.0.10:8790" } }
```

(The `"tailscale"` value for `bind` and `appBaseUrl` doesn't work in a container: the container
can't see the host's Tailscale interface, so give the address itself.)

## Update

```sh
docker compose pull && docker compose up -d
```

Your settings and data are in the volume, so they stay.

## How the image listens

Inside the container the server listens on the container's own network interface (the image sets
`LAUNCH_MONITOR_BIND=container`). Nothing outside the container reaches it except through the
ports you publish, so the host address in `ports:` is what decides who can open it. The
`"container"` value is ignored outside the image.

Port 8790 inside the container is fixed (the health check uses it). To use another port on the
host, change the left side only: `"127.0.0.1:9000:8790"`.

## Build it yourself

```sh
docker build -t launch-monitor --build-arg VERSION=1.2.3 .
```

The build makes the same app as the release archive, then copies it onto `node:24-alpine`.
