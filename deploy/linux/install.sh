#!/usr/bin/env bash
# Runs Launch Monitor from this source checkout as a systemd service (Debian, Ubuntu, Raspberry
# Pi OS and other systemd distributions). It builds the app, then installs and starts the unit.
#
#   deploy/linux/install.sh                    settings in ~/.config/launch-monitor
#   deploy/linux/install.sh --home /some/dir   settings (config.json, .env) in another folder
#   deploy/linux/install.sh --uninstall        stop and remove the service (keeps your data)
#
# Logs: journalctl -u launch-monitor -f
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
SERVICE=launch-monitor
RUN_USER="${SUDO_USER:-$(id -un)}"
RUN_HOME="$(getent passwd "$RUN_USER" | cut -d: -f6)"
SETTINGS="$RUN_HOME/.config/launch-monitor"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --uninstall)
      sudo systemctl disable --now "$SERVICE" 2>/dev/null || true
      sudo rm -f "/etc/systemd/system/$SERVICE.service"
      sudo systemctl daemon-reload
      echo "Removed the $SERVICE service. Your settings and data were kept."
      exit 0 ;;
    --home) SETTINGS="$2"; shift 2 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

command -v node >/dev/null || {
  echo "Node.js 24 or newer is needed: https://nodejs.org (or NodeSource for Debian/Ubuntu)." >&2
  exit 1
}
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[[ "$NODE_MAJOR" -ge 24 ]] || { echo "Node.js 24 or newer is needed, found $(node -v)." >&2; exit 1; }

case "$SETTINGS$APP_DIR" in
  *[[:space:]\|\&\;]*) echo "Paths with spaces or | & ; are not supported here: $SETTINGS / $APP_DIR" >&2; exit 1 ;;
esac

mkdir -p "$SETTINGS"
chmod 700 "$SETTINGS"
if [[ ! -f "$SETTINGS/config.json" ]]; then
  cp "$APP_DIR/config.example.json" "$SETTINGS/config.json"
  echo "Wrote $SETTINGS/config.json (data in $SETTINGS/data). Edit it to change providers or alerts."
fi
if [[ ! -f "$SETTINGS/.env" ]]; then
  cp "$APP_DIR/.env.example" "$SETTINGS/.env"
  chmod 600 "$SETTINGS/.env"
  echo "Wrote $SETTINGS/.env: fill it in to turn on email alerts, then: sudo systemctl restart $SERVICE"
fi

echo "== Building =="
(cd "$APP_DIR" && npm ci && npm run build)

NODE_BIN="$(command -v node)"
echo "== Installing the systemd unit (runs as $RUN_USER) =="
sed -e "s|__NODE__|$NODE_BIN|g" -e "s|__APP__|$APP_DIR|g" -e "s|__HOME__|$SETTINGS|g" -e "s|__USER__|$RUN_USER|g" \
  "$SCRIPT_DIR/launch-monitor.service" | sudo tee "/etc/systemd/system/$SERVICE.service" >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable "$SERVICE"
sudo systemctl restart "$SERVICE"
sleep 2
systemctl --no-pager --lines=5 status "$SERVICE" || true
echo
echo "Done. Open http://127.0.0.1:8790 on this machine. Logs: journalctl -u $SERVICE -f"
