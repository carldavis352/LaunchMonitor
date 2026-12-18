# Researched briefings with an AI agent (optional)

Launch Monitor works on its own: launches, rockets, astronauts and alerts all come from Launch
Library 2. What makes a launch page (and its alert email) say what the mission is *for* is a
**briefing**: a Markdown file in the data folder. You can write them by hand, or let an AI agent
research and write them on a schedule. The format is in [content-format.md](content-format.md).

The `research/` folder has ready-made prompts and a runner for [Claude Code](https://claude.com/claude-code)
(`claude -p`). Any agent that can browse the web and write files can follow the same prompts.

## Run a pass by hand

With Launch Monitor running and Claude Code installed and signed in, from a copy of this
repository:

```sh
research/run.sh research      # Linux/macOS
```

```powershell
powershell -ExecutionPolicy Bypass -File research\run.ps1 research
```

| Pass | What it does |
| --- | --- |
| `research` | Writes briefings for launches in the next 14 days that have none, rocket and crew notes they need, and official video links for recent and upcoming launches with none. |
| `verify` | Checks what was written in the last 2 days against primary sources, fixes mistakes, and writes a report to `verification/` in the data folder. |
| `verify-all` | The same over every file. Slow; once a month is plenty. |

The output goes to `research/research.log`. The agent finds the data folder by asking the app
(`/api/health`), so it writes where the app reads. Set `LAUNCH_MONITOR_URL` if the app is not
at `http://127.0.0.1:8790`.

## Run it every day

**Windows (Task Scheduler)**: from PowerShell, in the repository folder:

```powershell
$run = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$PWD\research\run.ps1`" research"
Register-ScheduledTask -TaskName 'Launch Monitor research' -Action $run `
  -Trigger (New-ScheduledTaskTrigger -Daily -At 8am)
```

**Linux/macOS (cron)**: `crontab -e`, then

```text
0 8 * * *  /path/to/LaunchMonitor/research/run.sh research && /path/to/LaunchMonitor/research/run.sh verify
```

Each pass uses your Claude plan's usage. A day with no new launches costs little: the agent
sees every launch already has a briefing and stops.
