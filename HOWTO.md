# Sentinels — Usage Guide

Sentinels observes devices you've already paired to Homey and turns their raw events into
state, incidents, and statistics. It never sends a command to a device — everything here is
read-only. There's nothing to configure at install time; monitors are created through a
Flow card or the Settings page, and managed from there afterwards. The availability scan starts on its own.

Want to see what the cards actually return? **[TUTORIAL.md](TUTORIAL.md)** walks through a pump, a door, a
voltage phase and a group with the tokens and messages you should get, and how to read them.

## Which one do I need?

Seven independent ways to watch something. Answer these in order — the first one that fits is
the one to use:

1. **Is it a boolean sensor** — a door/window contact, a motion sensor, anything that's simply
   true/false? → **State Monitor**.
2. **Are you comparing several devices of the same kind** — are all the doors closed, are all
   the lights off? → **State Group**.
3. **Is it a device that's on all the time**, cycling on its own with no single moment where a
   person "turns it on" — a freezer, a fridge? → **Activity Monitor**, set up once with **"Add
   activity monitor"**. One card, done — the compressor's own power cycling drives everything
   automatically.
4. **Is it a device with a distinct "on" moment, but the power reading during that on-time
   isn't clean enough to trust on its own** — no indicator light, draws nothing while idle, or
   you'd just rather decide "on" from something else you already trust (a native trigger, a
   button)? → **Activity Monitor, driven manually**: one Flow with **"Start monitoring
   device"** wired to whatever tells you it started, a second Flow with **"Stop monitoring
   device"** wired to whatever tells you it stopped. Two Flows instead of one card, in
   exchange for you deciding exactly what "on" means instead of a threshold guessing it.
5. **Is it about voltage staying in range**, not power/duration? → **Voltage Monitor**. A temperature (fridge, freezer, room)? → **Temperature Monitor**. Any other number (a tank level, humidity)? → **Range Monitor**. All three: see [MANUAL.md](MANUAL.md#the-eight-kinds). The energy of a whole room added up, with its readings? → **Zone Monitor**.
6. **Do you just want to know if a device stops working entirely** — not its activity, just
   whether it's still there and reporting? → **Availability**. Nothing to set up: the scan already
   checks every device; add a **watchdog** only to one you want a Flow for, with its own limit.

## 1. Activity Monitor — power-based devices

For anything with a meaningful, clean power draw when running: a fridge, a freezer, an oven.
machine.

1. In Settings → Monitors → Activity, click **Add activity monitor**.
   - **Capability** and **Device**: pick the capability first (`measure_power`), then the device. Sentinels
     auto-detects and tracks related capabilities (current, energy, voltage) on the same device, no need to add them.
   - **Activity threshold (W)**: the wattage above which the device counts as active. For a
     pump this might be 50W; for a fridge compressor, 20W. Leave it blank and the monitor looks at what
     Homey's own **Insights** logged for that device (the last 24 hours, then the last 7 days) and starts
     from the split it finds between standby and running power; with no Insights history, or no clear
     split, it starts at 40 W. Either way it stays *Calibrating* and replaces that starting value as soon
     as its own readings give a confident answer, and you can still type a number at any time.
   - A new monitor starts with no continuity/confirmation delay — if you later notice a device's power dips
     briefly between phases (a washer) and fragments into multiple cycles, or a noisy reading creates
     false starts, use **Edit** on the monitor (or the **"Update activity monitor"** Flow card) to add a
     continuity window or minimum confirmation without recreating the monitor.
   - **History from before the monitor existed.** In Settings → Monitors, a threshold monitor has a
     **Rebuild from Insights** link: the same detection rules are replayed over what Homey's Insights logged
     for the device in the last 7 days, and the cycles, time and energy they give are added in front of what
     the monitor recorded itself (the row then shows *history from Insights*). These are **estimates**:
     Insights keeps coarser readings than the live listener sees, so a short cycle can be missed or merged,
     and the energy is the power integrated over time. It works once per monitor; **Reset** removes the
     estimated rows and allows it again. Monitors driven by Start/Stop cards or a state have no threshold to
     replay and do not offer it.
2. Build Flows off **"Activity started"** / **"Activity finished"** — pick the monitor in the
   card's dropdown (required, so you always know which one you're reacting to). "Finished"
   carries duration, energy, and average/peak power/current as tokens.
3. Use **"Get activity statistics"** for a period (today/7 days/30 days/all) wherever you need
   the numbers without waiting for a trigger — cycle count, durations, energy, median cycle
   duration (and its 25th / 75th percentile, `p25_duration` / `p75_duration`, `p25_energy` /
   `p75_energy`, which show how much cycles vary around the median), and a week-over-week trend.
   The median and percentiles need at least 5 cycles; the trend needs at least 3 cycles in the
   previous week, otherwise it says "not enough data" instead of a misleading +200 %.
   **"Get usage pattern"** says *when* the monitor is used: the busiest weekday and hour of its cycles and how
   much of its time on falls in the day (06:00 to 22:00), over the last 7 days, the last 30 days or the whole
   history (up to a year of cycles). It works for State monitors too. It needs at least 5 cycles in the period
   (`enough_data` is false before that), compares weekdays by cycles per day so a weekday that occurs five times
   in the window is not favoured, and gives the weekday name and a ready sentence in the *Default message
   language*. In Settings, **Pattern** on an Activity or State monitor shows the same as a weekday-by-hour grid
   (cycles started, time on, energy in kWh or average power in W). Energy needs a device that reports kWh, and power
   is the average of the cycles while on, weighted by the time each spends in the hour; the card also returns
   `energy_total` and the hour with the highest average power (`peak_power_hour`, `peak_power`). Voltage monitors have no
   cycles and no pattern.
   The sentences the app writes itself (the `message` token of the availability triggers, the timeline entries, *Threshold calibrated*, the weekly `trend_summary`, *Generate text report*, *Get daily digest*, *Get usage pattern*) follow the *Default message language*, so a text-to-speech or a notification gets them in Portuguese even with Homey in English.
   **Condition "has not been active for at least N hours"** is the opposite of "has been active for more than N
   minutes": it is true when the monitor is idle and its last cycle ended at least N hours ago (a monitor that
   has not finished a cycle yet counts from its first recorded data). It is false while the monitor is running and
   before it has recorded anything, so it never fires on no evidence. Use it for a freezer, a pump or a door that
   should have cycled by now. It works with Activity and State monitors.
   **"Get standby ranking"** (Advanced Flow) and, in Settings, the **Standby energy** section list which monitors use
   the most while idle over 7 days, 30 days or all history: the total, the biggest one and a top 5 as lines
   (`1. Freezer: 1.40 kWh`). Language-neutral (no words to translate).
   It needs a device that reports kWh; monitors without it are not listed.
4. Message wording works out of the box — a new monitor already has a sensible default
   (`"%monitor% turned on (%power% W)"` / `"%monitor% turned off - %duration_human%, %energy%
   kWh (%count% today)"`), edit it if you want something different in Settings (Monitors tab →
   Activity sub-tab → "Edit messages"), same token-insert pattern as Voltage Monitor below. The
   "finished" message's `%count%` is today's cycle count, already including the one that just
   finished.

**No reliable power/standby signal?** A pure on/off pump or switch might never show a clean
threshold crossing — a microwave or freezer usually does (clear standby vs. running draw), so
they stay on the regular threshold flow above; a pump often doesn't. For those, skip "Add
activity monitor" entirely and use **"Start monitoring device"** / **"Stop monitoring device"**
instead — no separate creation step, the first "Start" run creates the monitor for that device
if it doesn't exist yet. Driven by whatever Flow logic you already trust, typically a native
"Power becomes greater than X" / "Power becomes less than X" trigger pair. The resulting
monitor never decides active/standby from its own power reading; only these two cards do — it
still tracks power/current/energy the whole time, so "Stop" still reports full duration/energy
tokens, same as a regular finished cycle. Both cards carry their own tokens (`message`, `power`
on Start; `duration`, `energy`, `average_power`/`max_power`, `average_current`/`max_current`,
`message` on Stop) usable right in the same Flow, in Advanced Flow mode — no separate Flow
listening on "Activity started"/"Activity finished" required.

**Gotcha**: the threshold is in Watts. If the capability picker shows something like "Power
Phase A" next to "Voltage Phase A" on a 3-phase device, make sure you picked the Watt one —
this card is not for voltage (see the Voltage Monitor section).

## 2. State Monitor — doors, motion, on/off sensors

For a boolean capability with no meaningful wattage: a door/window sensor, a presence sensor,
a plain on/off switch you don't have power data for.

1. In Settings → Monitors → State, click **Add state monitor**.
   - **Capability** / **Device**: only state-like capabilities are listed (contact, motion, on/off).
   - **Label when true** / **Label when false**: name the two states in your own words — e.g.
     "Open"/"Closed" for a door, "Detected"/"Clear" for a motion sensor. There's no "which one
     is active" choice to get backwards: both directions are tracked and reported side by
     side, the labels are purely for readability. If you leave them blank they default to
     "True"/"False".
2. **"State session started"** / **"State session finished"** fire on every transition into/out
   of the raw `true` value — each carries a `label` token (the state it just entered) plus
   duration on "finished". They work the same way as Activity Monitor's triggers, minus
   power/energy tokens (they don't apply here).
3. **"Get state statistics"** gives you session count, time spent as true *and* as false
   (`true_duration`/`false_duration`, plus their labels as tokens), median session duration,
   and the weekly trend.
4. Message wording defaults to `"%monitor% is now %label%"` / `"%monitor% is now %label%
   (%count% today)"` — works out of the box, editable in Settings → Monitors → State sub-tab →
   "Edit messages", same idea as Activity Monitor's.

## 3. Voltage Monitor — over/undervoltage on a phase

1. In Settings → Monitors → Voltage, click **Add voltage monitor**.
   - **Capability**: the picker only shows `measure_voltage*` capabilities — if your device is
     3-phase, make sure you pick the phase you actually mean (e.g. "Voltage Phase A", not
     "Power Phase A").
   - **Min voltage** / **Max voltage**: the safe range.
   - **Stabilization window**: suppresses events for the first few minutes after creation, so
     an initial noisy reading doesn't fire a false alarm before the monitor has settled.
2. A continuous excursion outside the range is **one incident**, not one event per bad
   reading — you get a single "Undervoltage detected"/"Overvoltage detected" trigger when it
   starts, and "Voltage returned to normal" (with the whole episode's min/max/average voltage
   and duration) when it ends.
3. Message wording for each of the three triggers is written **once, in Settings** (Monitors
   tab → Voltage sub-tab → "Edit messages" on the monitor), not as a Flow card argument — so
   you don't have to rebuild the sentence in every Flow. Tap a token button to insert it into
   whichever message field you last clicked. A **new** monitor starts with a real sentence for each
   (`%monitor% is in undervoltage - %voltage% V.` and so on) in the *Default message language* (see
   "Message wording" below); monitors created by an older version keep their empty messages until you fill
   them in.
4. If the same device also reports power or energy (a combined energy meter), the messages can use
   `%power%` and `%energy%` too; they render empty on a device that does not report them.


**Comparing two phases**: the condition **"Two voltage monitors are more than N% apart"** compares the
current readings of two Voltage monitors (percent of their average — |A - B| / average x 100), so a
three-phase meter watched as three separate monitors can flag `Fase B is 5.4% above Fase A` (118.0 V against
124.5 V) without a dedicated phase-imbalance monitor type. For more than two phases, chain it once per pair
with AND/OR in the same Flow. Reads as false while either monitor has no sample yet. Compare only monitors
that read the same thing: a meter with a CT on each phase (a Shelly 3EM) reads every phase against neutral,
but a device without a CT reads either phase-neutral (about 120 V) or phase-phase (about 220 V), and the
two kinds must not be compared with each other.

## 4. State Group — check several devices at once

For "are all the doors closed", "are all the lights off" — any check across two or more
devices of the same logical type.

1. In Settings → Groups tab, click **Add group** — give it a name, a type (doors, windows and garage doors/light/switch/valve), and pick which devices belong
   to it (at least two, all compatible with the chosen type).
2. Use **"Check state group"** in a Flow whenever you want the live result — it reads every
   device in the group right then. Tokens: matched/mismatch counts and a rendered message (edit
   the wording per match-count in the group's own settings, same token-insert pattern as above).
3. Condition **"[Group] has a mismatch"** works directly in a Flow's `AND`/`OR` — no separate
   "all match" card exists, since Homey's own condition-card negation toggle already covers
   that case.
4. Triggers **"Group mismatch detected"** / **"Group matched again"** fire on their own, the
   moment a member device changes: every member is watched live, so a door opening fires the
   trigger at once, and closing it fires "matched again". "Detected" fires once per mismatch, not
   again while it stays that way. A 5-minute check underneath catches what an event cannot (a
   member that turned unavailable) and keeps the daily "time mismatched" estimate.
5. A group is judged only once every member has reported a value. After the app starts, the groups are
   watched and checked about 20 seconds after the monitors, so the start does not do everything at once.

**If a device of the group is deleted from Homey**: the group keeps working with the others (the deleted
one is not counted as a mismatch). After it has been missing for three checks in a row (about 15 minutes) it
is removed from the group on its own and a line is added to the event log. To do it right away, use
**Clean up** on the group's row in Settings → Groups (it appears when a member is no longer in Homey), or
open **Edit**: the deleted members are listed in red under the device list, with **Remove now**. Saving the
form also drops them. A group left with fewer than two devices is kept but no longer checked: add a device
or delete it.

**If the trigger never fires although "Check now" shows a mismatch**: in Settings → Groups the
row says whether Flow thinks a mismatch was already reported ("Flow: mismatch reported since
..."). If it is stuck there, press **Reset Flow status**; the next change fires the trigger again.
"Check now" and the "Check state group" card never touch that state, which is why they can show a
mismatch the trigger did not report.

**Known limitation**: a group has no per-device history — it can't tell you "how many times did
any door open today," only "is it currently mismatched, and for how long today's checks have
seen it mismatched" (an estimate). For exact per-device numbers, add a State Monitor to those
devices.

## 5. Availability — find the devices that stopped talking

For any Homey device — not a Sentinels monitor, just a plain device. There are two layers with the
same rules.

**The all-devices scan (on by default).** Every device without a watchdog is checked with the
defaults, about two minutes after the app starts and then once an hour:

- **Not reporting** — silent for longer than the limit (12 h by default; a device Homey has never
  heard from is not called silent),
- **Unavailable** — the driver's own `available` flag is false (optionally only after staying so for
  a number of seconds),
- **Low battery** — `measure_battery` at or below the warning percent (30 by default).

Settings → Availability shows a tile for each, and tapping a tile filters the list. **Scan now**
runs it right away. Each row has an amber **Silent N d** badge when a device says `available` but
has gone quiet — battery sensors never flip that flag when they die. At the top of the tab the **Availability tracking** switch turns the all-devices scan on or off (off: only devices
with a watchdog are watched; turning it on scans at once). Each device without a watchdog also has a **Track** switch: turn it off and the scan leaves that
device out (it still shows in the list), turn it on again to bring it back. The **Apps** list lets you tick whole apps that the scan should not monitor (virtual devices that
only report when used, such as a light switched by a Flow) and give an app its **own silence limit in
hours** — solar panels are silent all night, so 36 h there keeps a real failure visible without a daily
false alarm.

New problems are announced **once**: the trigger **"A device needs attention"** (tokens: device, zone,
last seen, reason `stale`/`unavailable`/`low_battery`, battery; at most 10 per scan) and one entry in
the Homey timeline. The very first scan only records what is already wrong. A device that is merely
**silent** is not announced unless you tick "Also announce devices that are only silent" in Watchdog
defaults — a switch that only reports when pressed is silent all day.

**Watchdogs (opt-in, per device)** — for a device you care about more, with its own limit:

1. In Settings → Availability, click **Add watchdog** next to a device and set how many hours it may go without reporting. Tick
   *Ignore the "unavailable" status* for an appliance that goes unavailable on purpose (a washer that
   a cloud app marks offline when switched off): then only silence counts.
2. It fires **"Device became unavailable"** (token `reason`: `unavailable` or `stale`) and, on
   recovery, **"Device became available"** (with a `downtime` token). **"Watched device battery is
   low"** fires when its battery drops to the warning level, and **"Watched device battery is OK again"** when it
   recovers.
3. Condition **"[Device] is available"** checks the raw flag directly, no watchdog required — a quick
   guard, accurate only for well-behaved drivers.
4. A watchdog whose device is no longer in Homey is flagged after a few checks, and Settings offers to
   remove it.

**Watchdog defaults** (Settings → Availability → Watchdog defaults): hours without reporting for new
watchdogs and for the scan, minutes to wait after the app starts, seconds a device must stay
unavailable and a battery stay low before it counts, the battery warning (0 turns it off), Homey timeline
entries, whether to scan everything and how often.

**Widget**: "Sentinels Watchdogs" shows the same tiles on a dashboard, with a **Check now** button.

## One Flow for all of them

Every trigger that asks for a monitor, a group or a watched device starts its list with an **Any …** choice, such as
**Any voltage monitor in Sentinels** or **Any group in Sentinels**. Pick it and one Flow reacts to all of
them; the `monitor`, `group` or `device` token says which one it was. For several, type their names with a comma after each (`Phase A, Phase B, `) and pick the
combination from the list. Every event trigger also carries `timestamp` (ISO,
UTC, for scripts) and `time` (local, for a notification).

## When something is out of the ordinary

These cards compare what happens now with the monitor's own history (Activity and State monitors):

- **Still running long** (trigger): fires *while the cycle is still running*, once it reaches N x the monitor's median
  cycle. When a cycle starts the app sets one timer per multiplier your Flows use, and when it goes off the card fires
  only if that same cycle is still on, so no Flow has to check every few minutes. A Flow added or changed during a
  cycle gets its timer at once. A due time already past when the app restarts is skipped, so an alert is never repeated.
  Its `message` comes in the *Default message language*.
- **Cycle unusually long** (trigger): the same comparison, when the cycle ends.
- **Cycle count reached** (trigger): the Nth cycle of the day (a door opened 20 times).
- **usually does not start in this hour** (condition): under *Activity started*, true for an unusual hour (20 cycles needed).
- **has not been active for at least N hours** (condition): a pump or freezer that should have run by now.
- **Has a reading in the last minutes** (condition, every kind of monitor): false when the device stopped sending values
  although Homey still calls it available. Use it in a Flow that runs on a timer.

The median needs 5 finished cycles; until then the cards that compare with it stay quiet.

## The Settings page

Open the app's Settings from Homey. Three tabs:

- **Monitors** — sub-tabs for Activity / State / Voltage, each with its own table
  (state, stats, a small trend sparkline) and per row **Edit** and **Messages**, with the other actions (Pattern,
  Rebuild from Insights, Reset stats, Delete) in a **⋯** menu. A shared
  Today/7 Days/30 Days period selector applies across all three.
- **Availability** — the scan tiles and **Scan now**, **Watchdog defaults**, the **Apps** list, and every
  Homey device with its badge, last seen and its Add/Edit/Remove watchdog actions and its Track switch.
- **Groups** — existing groups (with a "Check now" for a live status, the state Flow holds and a
  reset for it) and the Add/Edit form.

**Add monitor** (the button on each sub-tab) picks the device in narrowing steps, because a long device list is the
hard part: **Capability** first, as one choice per family (a voltage is just *Voltage*, whatever its phases or
channels, with how many devices have it), then **Zone** (only zones that have a device with it, with counts, or *All
zones*), then the **Device** (type in **Search device** to narrow the list by name). Only when that device has more than one in the family (Phase A, B and C, or PV1 and PV2)
a last step, **Which one**, asks for the phase or channel; one monitor watches one of them. Activity monitors list
only power capabilities (`measure_power` and its phases). State monitors list, by default, only capabilities that
describe a state (alarms, on/off, locks, door and cover state, connection, playing, and multi-state ones whose id ends
in operation, state or status); tick **Show every capability** to also list buttons, settings and text.

The **Messages** form of a monitor has **Fill default wording**: it writes the ready-made sentences in the *Default message
language* (with a confirm if a box already has text), for going back to the starting wording after editing by hand.

**Edit** on an Activity, State or Voltage monitor can also **rename** it and **change its device** (it must
have the monitor's capability). The monitor keeps its history and settings, so a device that was re-paired
under a new id — or a typo in the name — no longer means deleting and starting over; after a device change
the live reading starts fresh and any "Device missing" badge clears.

**Reset stats** wipes cycles/history/live state while keeping the monitor's own configuration
(device, capability, threshold, settings) — for when the data itself was wrong (e.g. a
misconfigured capability recorded garbage before being fixed). **Delete** removes the monitor
entirely.

## The widgets

Widgets show on the Homey mobile app and dashboards; they do not work in the web app. All of them
refresh every 30 seconds while on screen, and their settings can be changed after adding them.

- **Sentinel** — pick one monitor or group in its settings (search by name). Shows current status, a
  Today/7 Days/30 Days switch, the headline numbers for that type and a small daily chart. A group
  always shows live matched/mismatch counts and the rendered message; 7 Days/30 Days add how much of
  the period it spent mismatched.
- **Sentinels Overview** — up to five picked items as one compact list, or **Show every monitor**
  (optionally only one kind), problems first, with an optional title.
- **Sentinels Timeline** — the latest events across all monitors.
- **Sentinels Health** — one card with four rows: **Devices** (unavailable, not reporting, low battery, from the scan and the watchdogs), **Running now** (activity monitors that are active; it only informs), **Voltage** (monitors outside their band) and **Groups** (groups Flow has been told are mismatched). Each row has a coloured light and the names involved; the pill on top says "All good" or how many rows need attention. Rows with nothing configured are left out.
- **Sentinels Watchdogs** — tiles for not reporting / unavailable / low battery / OK that filter the
  list, the zone of each device, a **Check now** button, an optional title and "only devices with a
  problem".
- **Sentinels Voltage** — each voltage monitor's current reading against its configured band.
- **Sentinels Temperature** — each thermometer now, today's range, last reading and battery.
- **Sentinels Range** — each range monitor now, its line over 24 hours or 7 days, and its usual value when what changes it starts and stops.
- **Sentinels Zone** — each zone monitor: its measured energy today, over 7 or 30 days, a bar per appliance, and its readings.
- **Sentinels Solar** — solar production per day of a month or per month of a year, every solar panel together, from Homey Energy's own reports; arrows go back in time and a tap on a bar shows its value.

## Message wording — examples in Portuguese

Homey's own interface has no Portuguese, so nothing here is ever forced on you: every message is a template
you write once, in your own language, under the monitor's **Message** action in Settings (the token buttons
insert the `%placeholders%`), and you can always overwrite whatever it starts with.

**Default message language** (Settings → Monitors → Message format) decides the ready-made sentences a **new**
Activity, State or Voltage monitor or group starts with (a group's boxes left blank are filled when it is first saved, and a blank conjunction takes that language's "and"),
and what a group's **Fill default wording for this type** button writes into its three boxes (only when you click it,
asking before it replaces text). The choices are
*Same as Homey* (Homey's own language, English when the app has no wording for it), Dansk, Deutsch, English,
Español, Français, Italiano, Nederlands, Norsk, **Português** and Svenska — Portuguese can be chosen even
though Homey is not available in it. It never changes a monitor that already exists or a message you wrote,
and Polish, Russian, Korean and Arabic are not offered (Polish needs a native check; the others are not
Latin-alphabet). The Portuguese default for a finished cycle is `%monitor% desligou - %duration_human%,
%energy% kWh (%count% hoje)`. Some more ready-made Portuguese ones, to copy and adjust:

| Where | Template |
|---|---|
| Activity, started | `%monitor% ligou (%power% W)` |
| Activity, finished | `%monitor% desligou: %duration_human%, %energy% kWh (%count% %count:ciclo|ciclos% hoje)` |
| Activity, with the time | `%time% - %monitor% terminou em %duration_human%, consumo de %energy% kWh` |
| State (door, motion), started | `%monitor% agora está %label%` |
| State, finished | `%monitor% voltou a %label% depois de %duration_human% (%count% hoje)` |
| Voltage, undervoltage | `Tensão baixa em %monitor%: %voltage% V` |
| Voltage, overvoltage | `Tensão alta em %monitor%: %voltage% V` |
| Voltage, back to normal | `%monitor% normalizou depois de %duration_human% (mínimo %min_voltage% V, máximo %max_voltage% V)` |
| Group, everything matches | `Tudo certo em %group%.` |
| Group, one mismatch | `Atenção: %items% está fora do esperado em %group%.` |
| Group, several mismatches | `Há %count% %count:item aberto|itens abertos% em %group%: %items%.` |

Notes:
- Accents (`á ã ç é ê í ó õ ú`) are fine and cost nothing extra. Emoji, the long dash and curly quotes work in
  a message but make every settings write use twice the memory, so plain punctuation is kinder to the Homey.
- `%count:vez|vezes%` picks the first word when the count is exactly 1 and the second otherwise.
- For "1,5 kWh" instead of "1.5 kWh", tick **Use a comma as the decimal separator** at the bottom of
  Settings → Monitors. It only changes the wording of messages; Flow tokens of type number keep the dot.
- `%time%` writes the local time of the event; the Homey timeline already shows when each entry was made,
  so leave it out there.

## If a device is deleted from Homey

- **A monitor** (Activity, State or Voltage) whose device no longer exists is flagged with a red **Device
  missing** badge in Settings and stops retrying (it used to log "Not Found" every few minutes for ever). The
  flag comes from the hourly availability scan, or from the monitor failing to start five times in a row with
  "Not Found" (about 8 minutes, so a Homey that is still starting up is not mistaken for a deletion). The monitor
  and its history are **kept**: delete it in Settings if it is not needed. If the device comes back, the badge
  goes away and the monitor is started again on its own.
- **A group** keeps working with its other members and drops the missing one by itself after three checks (see
  State Group).
- **A watchdog** is flagged for cleanup (see Availability).

The first line of the log after a start says what is running, for example `Watching: 5 activity, 3 state and 1
voltage monitors, 3 groups (25 devices), 4 watchdogs; availability scan every 60 min`.

## Common pitfalls, all in one place

- **Power vs Voltage capability** on a multi-phase device — the capability pickers for
  Activity and Voltage monitors filter to the right kind, but double-check the exact phase.
- **Token-returning cards need Advanced Flow** — `get_activity_statistics`,
  `get_voltage_statistics`, `get_state_statistics`, `get_usage_pattern`,
  `get_group_statistics`, `check_state_group`, `generate_text_report`, `export_data`,
  `start_monitoring_device`, and `stop_monitoring_device` only appear as
  selectable cards in the Advanced Flow editor; Homey hides any action card with output tokens
  from the standard editor entirely. There's no token-free variant — react to a monitor's own
  trigger cards in a Standard Flow instead, they already carry a ready-to-use `message` token.
- **Number tokens are rounded to three decimals** as they leave the app, like inside messages
  (`3.92`, not `3.9199999999999997`). Whole numbers are left alone, and a number with no data is `0`
  (Homey rejects an empty number token).
- **`timestamp` is UTC, `time` is local.** Triggers with a moment carry both: `timestamp` is an ISO
  string in UTC (`2026-09-23T13:14:14.591Z`, for scripts), `time` is `2026-09-23 10:14:14` in your time
  zone. Use `time` (or `%time%` in a template) for a person; the Homey timeline already shows when each
  entry was made, so the `message` alone is usually enough there.
- **"Check now" and the trigger can disagree** for a group — see State Group above (Reset Flow status).
- **A device with `last seen never`** is not treated as silent; there is no date to compare.
