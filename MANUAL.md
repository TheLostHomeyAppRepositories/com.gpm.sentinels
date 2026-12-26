# Sentinels: mini manual

Sentinels 1.0.16 · Homey Pro, firmware 12.4.0 or newer

Sentinels reads the devices you already have in Homey and tells you what they are doing: when a pump runs and for
how long, when a door was left open, when the voltage drops, when a sensor goes quiet.

For every detail, see [HOWTO.md](HOWTO.md). For worked examples with real tokens, see [TUTORIAL.md](TUTORIAL.md).

**Contents:**
[What it is](#what-it-is) ·
[Which monitor](#which-monitor-do-i-need) ·
[First monitor](#your-first-monitor-in-two-minutes) ·
[The eight kinds](#the-eight-kinds) ·
[Flows](#flows) ·
[Out of the ordinary](#when-something-is-out-of-the-ordinary) ·
[Messages and language](#messages-and-language) ·
[Widgets](#widgets) ·
[Problems](#problems-and-bug-reports)

## What it is

Sentinels is **read-only**: it never switches anything on or off. It asks for the Homey API permission only because
that is the only way to read devices that belong to other apps.

Everything is set up in the app's **Settings** page. From there the app keeps statistics, fires **Flow triggers**
with ready-made messages, and feeds eight **dashboard widgets**. History stays on the Homey, encrypted: every reading in
detail for 7 days, a summary per day for 90 days, and each cycle for a year.

## Which monitor do I need?

| You want to know | Use | Example |
|---|---|---|
| When something runs, for how long, how much energy | Activity monitor | Well pump, freezer, washer |
| When something is open, on or detected | State monitor | Door, light, motion sensor, "Running" state of an appliance |
| If the mains voltage leaves a safe range | Voltage monitor | Each phase of an energy meter |
| If a fridge, a freezer or a room gets too warm or too cold | Temperature monitor | Thermometer in the freezer |
| How full a tank is over the day, or when the humidity gets too high | Range monitor | Level sensor in the water tank |
| What the appliances of one room use together | Zone monitor | Plugs and thermometer in the kitchen |
| If several devices are all as expected | Group | All doors and windows closed, all lights off |
| If a device stopped working or its battery is low | Availability | Any device; nothing to set up |

## Your first monitor in two minutes

1. Open **Homey › Apps › Sentinels › Settings** and go to **Monitors › Activity**.
2. Click **Add activity monitor**. Pick the capability (`Power`), then the zone, then the device. Use **Search
   device** if the list is long.
3. Leave **Activity threshold** blank. Sentinels looks at what Homey Insights already logged for that device and
   picks the split between idle and running. The monitor shows *Calibrating* until its own readings confirm it.
4. Save. The row shows the live state, and every finished cycle adds to the statistics.
5. Create a Flow with **Activity finished** and send its `message` token as a notification.

> **WHEN** Activity finished · *Bomba do poço* \
> **THEN** Send notification: `[[message]]`

The message comes ready, for example *Bomba do poço desligou - 50 min, 1,24 kWh (3 hoje)*, in the language you
chose (see [Messages and language](#messages-and-language)).

## The eight kinds

- **Activity**: turns a power reading into cycles: duration, energy, average and peak power. Learns its own
  threshold. For a device without a clean power signal, two Flows with **Start monitoring device** and **Stop
  monitoring device** decide when it runs.
- **State**: any on/off or multi-state capability. Pick a type (open / closed, on / off, raining / dry) or use your own words. Counts
  sessions and time in each state.
- **Voltage**: set a minimum and maximum. A run of bad readings is one incident: one trigger when it starts, one
  with min, max and duration when it ends.
- **Temperature**: set a minimum, a maximum, both or none (then it only keeps the history). It alerts after 30 minutes outside, so an opened door does not
  count. After 3 hours without a reading it says so instead of trusting the old value. Both times can be changed.
- **Range**: any other measured number, such as a tank level, humidity or CO2. It keeps the history as a line. A minimum
  and a maximum are optional.
- **Zone**: one room on one card. Tick its energy meters and its sensors; a device of another zone can be ticked too.
  - The energy is what the meters measured, added up per local day, with the share of each appliance. What has no meter is
    not in it. It counts from the moment you add the monitor.
  - **When two meters measure the same appliance** (a smart plug and the appliance's own app), tick only one, or it counts
    twice. The app cannot see that they are the same.
  - Temperature, humidity and other readings are shown with their own value, never averaged. One older than 3 hours is not shown.
  - Unticking a meter also removes what it had added to the history.
- **Groups**: two or more doors (windows and garage doors too), lights, switches or valves with an expected state. Fires the moment
  one member is wrong, and again when all are right. A member without a reading is not counted as closed or off: a check
  lists it, and the group does not report that all is right until it has one. A door with both a contact sensor and an opener
  is read through the sensor.
- **Availability**: checks every device once an hour: not reporting, unavailable, low battery. Add a **watchdog**
  to a device you want its own triggers and limit for.

### What changes this value?

A Temperature or Range monitor can be told what acts on it: an air conditioner, a pump, an extractor fan. Choose a device
that turns on and off, or an Activity or State monitor (the right choice for a pump on an energy meter). That is all to set.

- **It learns.** The list says `Learning what Pump does: 3 of 5 runs`, then `Pump usually raises it by 33 % in 30 min`.
- **It warns.** When a run lasts as long as it usually needs and does less than a quarter of the usual change, the card
  **Appliance not heating or cooling as usual** or **Appliance not changing the value as usual** fires, once per run. Its
  list shows only the monitors that have something chosen here.
- **It stays quiet** while learning, when the value was already where the appliance usually brings it (a room that is
  already cold), when it was switched off early, when the sensor has no recent reading (it waits for the next one
  first), when the appliance cannot be reached, and when there is no clear
  pattern (`no clear effect so far`). A value that changes while the appliance is off means nothing to it.

It compares with the last 20 runs. It shows that something is different, not why: an open window and a broken air
conditioner look the same.

### Short pauses

**More options** on a State monitor joins short pauses: with `20` minutes, rain that stops for ten minutes and starts again
is one rain. The pause counts as active, and the *finished* message comes 20 minutes after the real end, with the right duration.

**Edit** on a monitor can rename it or move it to another device without losing its history. **Reset stats** clears
the numbers and keeps the setup.

## Flows

### One Flow for all of them

Every trigger that asks for a monitor, group or device starts its list with an **Any …** choice: Any voltage
monitor in Sentinels, Any group in Sentinels, Any watched device in Sentinels and so on. Pick it and one Flow
covers all of them, including the ones you add later. It means the monitors you made in Sentinels, not every device in
Homey that has such a value, and the list says how many there are now. The `monitor`, `group` or `device` token says which one it
was.

**Several, but not all.** Type the names in the card's search box with a comma after each: `Phase A, Phase B, ` offers *Phase A,
Phase B* and that pair with every other monitor. Pick the line you want. A monitor you add later is not included until you choose
again.

> **WHEN** State session started · *Any state monitor in Sentinels* \
> **THEN** Send notification: `[[message]]` at `[[time]]`

### Which monitors have a Flow?

In Settings, every monitor, zone and group says which triggers your Flows use for it:

- `Flow alerts: overvoltage, back to normal (through "Any")`: only cards set to **Any …** cover it.
- `Flow alerts: out of range`: at least one card is set to this monitor.
- `No Flow alerts`: no trigger of this app covers it. That is fine for a monitor that only keeps history.

A trigger that cannot fire is left out: *out of range* without a limit, *no usual effect* without an appliance. Homey does not
tell the app which Flow a card is in, and Flows that are switched off may be counted too. Flows that only use conditions
or actions are not counted.

### Tokens worth knowing

- `message`: the ready sentence, in your language.
- `time`: local time, for people. `timestamp`: ISO in UTC, for scripts.
- `duration_human`: "1 h 3 min". `duration`: the same in seconds.

### Cards that return numbers need Advanced Flow

Get activity statistics, Get state statistics, Get voltage statistics, Get temperature statistics, Get range statistics, Get zone statistics, Get usage pattern, Get group statistics,
Check state group, Generate text report, Get standby ranking, Get daily digest and Export data as JSON only show in
the **Advanced Flow** editor. Homey hides action cards with tokens from the standard editor.

> **WHEN** Every Sunday at 20:00 \
> **THEN** Generate text report · *Bomba do poço* · last 7 days \
> **THEN** Send notification: `[[report]]`

Result: *Bomba do poço (últimos 7 dias): ciclos 16, energia 22,29 kWh, ligado 14 h 36 min.*

## When something is out of the ordinary

Statistics update with every reading. These cards compare what is happening now with the monitor's own history,
so you are told about the unusual and not about every event.

| Out of the ordinary | Card | Tells you |
|---|---|---|
| Running much longer than usual | Trigger **Still running long** (N × its usual cycle) | While it is still running |
| A cycle that was too long | Trigger **Cycle unusually long** | When the cycle ends |
| Too many times today | Trigger **Cycle count reached** | On the Nth cycle |
| Running at an unusual hour | Condition **usually does not start in this hour**, under Activity started | When it starts |
| Has not run for too long | Condition **has not been active for at least N hours** | When a timed Flow checks |
| A sensor stopped sending values | Condition **Has a reading in the last minutes** | When a timed Flow checks |
| Voltage out of range | Triggers **Undervoltage** / **Overvoltage detected** | At once |
| Fridge or freezer too warm | Trigger **Temperature out of range** | After the time you set, 30 min by default |
| A thermometer that stopped sending readings | Trigger **Temperature sensor stopped reporting** | After the time you set, 3 h by default |
| Water tank too low | Trigger **Value out of range** | Set a minimum on the range monitor |
| A room used more energy than usual for a day | Trigger **Zone used more energy than its limit** | Once a day, when the total passes the limit you set |
| A door left open, a light left on | Trigger **Group mismatch detected** | At once |
| A device dead or its battery low | **A device needs attention**, or a watchdog's triggers | At the next scan |

> **WHEN** *Bomba do poço* is still running after **2**× its usual duration \
> **THEN** Send notification: `[[monitor]]` running for `[[duration_human]]`, usually `[[median_duration_human]]`

The cards that compare with "usual" need a few finished cycles first: 5 for the median duration, 20 for the usual
hours.

## Messages and language

Each monitor and group has its own message templates, set under **Messages** in Settings. Tap a token button to
insert `%monitor%`, `%duration_human%`, `%energy%` and so on. **Fill default wording** writes the ready-made sentences
back.

**Default message language** (Settings › Monitors) sets the language of those ready-made sentences and of the texts
the app writes itself: reports, the daily digest, the weekly trend, weekday names. Choices: Dansk, Deutsch, English,
Español, Français, Italiano, Nederlands, Norsk, Português and Svenska.

The Flow cards, widgets and Settings page follow Homey's own language: English, Nederlands, Deutsch, Français,
Italiano, Español, Svenska, Norsk or Dansk.

**About Portuguese.** Homey itself is not available in Portuguese, so the Flow cards and the Settings page cannot be
either. The author is Brazilian, so Portuguese (Brazil) was added for what the app writes: the messages and the text
tokens. Choose *Português* and notifications and speech come out in Portuguese whatever language Homey is set to.

- `%count:vez|vezes%` writes the first word when the count is 1 and the second otherwise.
- Tick **Use a comma as the decimal separator** for "1,5 kWh". Number tokens keep the dot.
- A message you wrote is never replaced when you change the language.

## Widgets

Widgets work on the Homey mobile app and dashboards, not in the web app.

| Widget | Shows |
|---|---|
| Sentinel | One monitor or group: status, today / 7 / 30 days, a small daily chart |
| Overview | Several monitors as a compact list, problems first |
| Timeline | The latest events of every monitor |
| Health | Devices, running now, voltage, temperature, range and groups, each with a light |
| Watchdogs | Not reporting, unavailable, low battery, with Check now |
| Voltage | Each phase against its band |
| Temperature | Each thermometer now, today's range, last reading and battery |
| Range | Each range monitor now, its line over 24 h or 7 days, and its usual value when what changes it starts and stops |
| Zone | Each zone's measured energy today, over 7 or 30 days, a bar per appliance, and its readings |
| Solar | Production per day or per month, from Homey Energy |

## Problems and bug reports

- **A trigger never fires.** Check that the card's monitor is the right one, or pick **Any …**. Cards that compare
  with "usual" stay quiet until the monitor has enough cycles.
- **A group shows a mismatch but the trigger did not fire.** In Settings › Groups, the row says what Flow was last
  told. **Reset Flow status** makes the next change fire again.
- **Calibrating for a long time.** The device needs both idle and running readings. Type a threshold to end it.
- **Device missing badge.** The device was deleted from Homey. The monitor and its history stay until you delete it.
- **Is the app itself all right?** Settings › **Diagnostics** shows the version, the history database, the last save,
  memory, Homey's CPU and memory warnings, the last error and when each monitor last got a reading. One CPU warning
  right after the app starts is normal; Homey stops an app only when the count reaches its limit.

To report a problem: turn on **Detailed log** in Settings, repeat what went wrong, then tap **Copy report** in
Settings › Diagnostics and post it in the [forum topic](https://community.homey.app/t/162155) or a [GitHub issue](https://github.com/gpmachado/homey-sentinels/issues)
with what you did and what you expected. The report is in English and leaves out device and monitor names.

---

Homey App Store: <https://homey.app/a/com.gpm.sentinels>
