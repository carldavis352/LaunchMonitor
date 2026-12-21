# Email alerts

Alerts can also go to Home Assistant, with or without email: see
[home-assistant.md](home-assistant.md).

Launch Monitor checks the upcoming launches every 15 minutes and emails you:

- **before each launch**: by default about 24 hours and about 1 hour before. Each alert is sent
  once per launch; if the launch slips by more than two hours, it is sent again for the new time.
  The 1-hour alert is skipped for launches whose time is only known to the day or coarser.
- **when a new launch is scheduled** (`alertOnNew`). The first check after you turn this on
  only records what is already scheduled, so you are not sent the whole list.
- **when a placeholder date becomes firm** (`alertOnDateSet`): a launch listed as "NET March"
  gets a real date and time.

Each email has the time in your time zone and UTC, the provider, rocket, pad, mission type and
orbit, the mission description, the summary of its briefing when there is one, video links, and
a link back to the app. What was sent is recorded in `notification-state.json` in the data
folder, so restarts never send an alert twice.

## Set up Gmail

Alerts are sent through a Gmail account with an **app password**, a separate password that can
only send mail and that you can revoke at any time. Your normal password is never used.

1. Turn on [2-Step Verification](https://myaccount.google.com/signinoptions/two-step-verification)
   for the Google account that will send the alerts (any Gmail account; a separate one for alerts
   is fine).
2. Create an app password at [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords).
   Google shows 16 letters; copy them.
3. Give them to Launch Monitor:
   - **Windows installer**: on the *Email alerts* page of the installer. Later, edit `.env` in
     the settings folder (tray icon → *Open settings folder*).
   - **Everywhere else**: copy `.env.example` to `.env` beside `config.json` and fill it in:

     ```sh
     GMAIL_USER='alerts@example.com'
     GMAIL_APP_PASSWORD='abcdefghijklmnop'
     ALERT_TO_EMAIL='you@example.com'
     ```

   `ALERT_TO_EMAIL` is where alerts go; it can be any address, and it can be the same account.
4. Restart Launch Monitor (tray icon → *Restart the server*, or
   `sudo systemctl restart launch-monitor`), then send a test: tray icon → *Send a test email*,
   or

   ```sh
   curl -X POST http://127.0.0.1:8790/api/notifications/test
   ```

The web app's header shows **alerts on** once email is configured. `GET /api/status` shows the
last check, its error if any, and the last alerts sent.

Keep `.env` private: it is never committed, never logged and never sent to the browser. With it
missing or empty, Launch Monitor works normally and simply sends no email.

## Choose when alerts go out

In `config.json` ([configuration.md](configuration.md)):

```json
{
  "notifications": {
    "enabled": true,
    "leadTimesHours": [24, 1],
    "alertOnNew": true,
    "alertOnDateSet": true,
    "checkIntervalMinutes": 15,
    "appBaseUrl": "http://127.0.0.1:8790"
  }
}
```

- `leadTimesHours`: any number of hours before launch, such as `[72, 24, 2]`. Only the most
  urgent due alert is sent, so a launch first seen 30 minutes out gets one email, not three.
- `appBaseUrl`: the address used for links in emails. Use `"tailscale"` so the links open from
  your phone over Tailscale (see [configuration.md](configuration.md#reach-it-from-your-phone-tailscale)).
- `enabled: false` stops all alerts; the app keeps working.

Which launches you are alerted about follows `providers`.
