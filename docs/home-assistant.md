# Home Assistant

Launch Monitor works with [Home Assistant](https://www.home-assistant.io) in two ways, and you
can use either or both:

- **Sensors**: Home Assistant reads the next launch from Launch Monitor, for a dashboard card, a
  countdown, or an automation that runs at launch time.
- **Alerts**: Launch Monitor sends each alert (a day and an hour before a launch, a new launch, a
  firm date) to a Home Assistant webhook, so an automation can notify your phone, flash a light,
  or anything else. This works with or without email.

## Where each one runs

Home Assistant has to reach Launch Monitor for the sensors, and Launch Monitor has to reach Home
Assistant for the alerts. Launch Monitor listens on loopback only, so:

- **Both on one machine** (for example both in Docker, see [docker.md](docker.md)): Home
  Assistant reads `http://127.0.0.1:8790` when it uses the host network (the usual way to run
  it), and Launch Monitor reaches Home Assistant at `http://host.docker.internal:8123` (set up
  in `compose.yaml`). When both are in the same Compose file without the host network, they reach
  each other by service name instead: `http://launch-monitor:8790` and
  `http://homeassistant:8123`.
- **On different machines** (for example Home Assistant OS on its own box): use
  [Tailscale](https://tailscale.com) on both (Home Assistant has a Tailscale add-on), and listen
  on Launch Monitor's Tailscale address: `"bind": ["127.0.0.1", "tailscale"]` in `config.json`,
  or in Docker publish the port on that address (see [docker.md](docker.md)). Then use
  `http://100.64.0.10:8790` (Launch Monitor's Tailscale address) below, and Home Assistant's
  Tailscale address for the webhook.

Replace `http://127.0.0.1:8790` below with the address that fits.

## Sensors

`GET /api/homeassistant` returns the next launch and the five after it:

```json
{
  "state": "Starlink Group 10-5",
  "next": {
    "id": "0d2f…",
    "name": "Starlink Group 10-5",
    "provider": "SpaceX",
    "rocket": "Falcon 9 Block 5",
    "net": "2026-07-20T13:00:00Z",
    "netPrecision": "Second",
    "status": "Go for Launch",
    "mission": "Starlink Group 10-5",
    "pad": "Space Launch Complex 40",
    "location": "Cape Canaveral SFS, FL, USA",
    "image": "https://…",
    "webcastUrl": "https://…",
    "url": "http://127.0.0.1:8790/launches/0d2f…",
    "secondsUntil": 3600
  },
  "upcoming": [ { "id": "…", "name": "…", "net": "…" } ],
  "upcomingCount": 6,
  "fetchedAt": "2026-07-20T11:55:00.000Z",
  "stale": false
}
```

`net` is the launch time in UTC; Home Assistant shows it in your time zone. A launch stays as
`next` for an hour after its time, so a hold or a launch in flight still shows. `stale` is true
when Launch Library couldn't be reached and older data is shown.

Add this to `configuration.yaml` and restart Home Assistant:

```yaml
rest:
  - resource: http://127.0.0.1:8790/api/homeassistant
    scan_interval: 300
    sensor:
      - name: Next rocket launch
        unique_id: launch_monitor_next_launch
        icon: mdi:rocket-launch
        value_template: "{{ value_json.state }}"
        json_attributes_path: "$.next"
        json_attributes:
          - provider
          - rocket
          - status
          - mission
          - location
          - netPrecision
          - webcastUrl
          - url
          - image
      - name: Next rocket launch time
        unique_id: launch_monitor_next_launch_time
        device_class: timestamp
        value_template: "{{ value_json.next.net if value_json.next else none }}"
      - name: Upcoming rocket launches
        unique_id: launch_monitor_upcoming_launches
        icon: mdi:rocket
        value_template: "{{ value_json.upcomingCount }}"
        json_attributes:
          - upcoming
```

Launch Monitor asks Launch Library at most once an hour whatever `scan_interval` is (its free
tier allows about 15 requests an hour), so a short interval costs nothing.

A dashboard card:

```yaml
type: entities
title: Next launch
entities:
  - entity: sensor.next_rocket_launch
  - entity: sensor.next_rocket_launch_time
    format: relative
  - type: attribute
    entity: sensor.next_rocket_launch
    attribute: rocket
  - type: attribute
    entity: sensor.next_rocket_launch
    attribute: status
```

An automation can run at launch time with a time trigger on `sensor.next_rocket_launch_time`.
For example, to turn a light on 10 minutes before:

```yaml
triggers:
  - trigger: time
    at:
      entity_id: sensor.next_rocket_launch_time
      offset: "-00:10:00"
actions:
  - action: light.turn_on
    target:
      entity_id: light.living_room
```

## Alerts to a webhook

1. In Home Assistant, create an automation with a **Webhook** trigger. Give it a long, random
   webhook ID: anyone who knows the URL can trigger the automation. In YAML:

   ```yaml
   alias: Launch Monitor alert
   triggers:
     - trigger: webhook
       webhook_id: launch-monitor-<a long random string>
       allowed_methods: [POST]
       local_only: true
   actions:
     - action: notify.mobile_app_your_phone
       data:
         title: "{{ trigger.json.title }}"
         message: "{{ trigger.json.message }}"
         data:
           url: "{{ trigger.json.launch.url if trigger.json.launch else '' }}"
   ```

   Use `local_only: false` if Launch Monitor reaches Home Assistant over Tailscale.

2. Put the webhook URL in Launch Monitor's `.env` and restart it:

   ```sh
   HOME_ASSISTANT_WEBHOOK_URL=http://host.docker.internal:8123/api/webhook/launch-monitor-<the same string>
   ```

3. Send a test alert: `curl -X POST http://127.0.0.1:8790/api/notifications/test` on the machine
   running Launch Monitor (or **Send a test email** in the Windows tray menu). It goes to email
   (when set up) and to Home Assistant, as a `test` event.

Each alert is posted as JSON:

```json
{
  "event": "launch_alert",
  "title": "Starlink Group 10-5 launches in ~1 hour",
  "message": "SpaceX Falcon 9 Block 5 from Cape Canaveral SFS, FL, USA",
  "tierHours": 1,
  "launch": { "id": "…", "name": "…", "net": "…", "url": "…", "webcastUrl": "…" }
}
```

`event` is `launch_alert` (with `tierHours`), `new_launch`, `date_set` or `test`; `launch` has
the same fields as `next` in the sensor (without `secondsUntil`) and is `null` for `test`. To
treat them differently, use a `choose` on `trigger.json.event`, for example to notify only an
hour before:

```yaml
conditions:
  - condition: template
    value_template: "{{ trigger.json.event == 'launch_alert' and trigger.json.tierHours == 1 }}"
```

When and for which launches alerts go out is set in `config.json`, the same as for email: see
[alerts.md](alerts.md#choose-when-alerts-go-out). An alert counts as sent once email or Home
Assistant has taken it; if neither can be reached, it is tried again at the next check.
