#!/usr/bin/env bash
# Runs a research or verification pass with Claude Code (claude -p), which must be installed and
# signed in. It writes into the data folder of the Launch Monitor at LAUNCH_MONITOR_URL.
#
#   research/run.sh research        write briefings and notes for the next 14 days' launches
#   research/run.sh verify          check what the research wrote in the last 2 days
#   research/run.sh verify-all      check every briefing and note (slow)
#
# Schedule it with cron, e.g. daily at 08:00:  0 8 * * *  /path/to/LaunchMonitor/research/run.sh research
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
URL="${LAUNCH_MONITOR_URL:-http://127.0.0.1:8790}"
LOG="${LAUNCH_MONITOR_RESEARCH_LOG:-$DIR/research.log}"
TOOLS="WebFetch,WebSearch,Read,Write,Edit,Glob,Grep"

case "${1:-}" in
  research) PROMPT="$DIR/research-prompt.md"; SCOPE='' ;;
  verify) PROMPT="$DIR/verify-prompt.md"; SCOPE=' whose frontmatter "retrieved" date is in the last 2 days' ;;
  verify-all) PROMPT="$DIR/verify-prompt.md"; SCOPE='' ;;
  *) echo "usage: $0 research|verify|verify-all" >&2; exit 2 ;;
esac

curl -fsS "$URL/api/health" >/dev/null || { echo "Launch Monitor is not answering at $URL" >&2; exit 1; }
text="$(sed -e "s|{{URL}}|$URL|g" -e "s|{{SCOPE}}|$SCOPE|g" "$PROMPT")"
cd "$DIR/.."
{
  echo "==== $1 started $(date -Is) ===="
  claude -p "$text" --allowedTools "$TOOLS" < /dev/null || echo "claude exited with $?"
  echo "==== $1 finished $(date -Is) ===="
} >> "$LOG" 2>&1
