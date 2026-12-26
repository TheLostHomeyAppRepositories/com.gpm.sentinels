# TODO

### Diagnostics tab in Settings: DONE 2026-11-16, to verify on the Homey

Settings › Diagnostics (`GET /diagnostics`, `lib/app/diagnostics.js`, `settings/diagnostics.js`): version and build, Node and
SQLite, the history database (size, degraded mode, storage warnings), last save and last consolidation, the heap in use
(the Homey sandbox refuses the process RSS), the latest CPU and memory warning from Homey, the last logged error, watched device values, and each monitor's
last reading with its calibrating / device missing flags. Built only from memory, loaded when the tab opens or Refresh is
tapped, never on a timer. **Copy report** puts a short English report without device or monitor names on the clipboard,
and shows it selected for copying by hand when the Settings frame refuses the clipboard. To check on the Homey: the copy
button on a phone, the four tabs on a narrow screen, and the CPU warning row after a restart. Possible next steps: a
"last scan" detail for watchdogs, and a counter of failed saves.

### Default message language, Portuguese included: DONE 2026-10-03 (not in a published version yet)

Settings → Monitors → Message format → *Default message language* (Same as Homey, or one of ten languages, Portuguese
among them) decides the ready-made wording that **new** Activity, State and Voltage monitors start with and that a
group's *Fill default wording* button writes; `lib/wording.js` reads it from `locales/<code>.json` (pt.json is new, and
every language gained the Activity and State sentences). It only sets the starting text: the free-text fields stay as
editable as before and existing monitors are never touched. Seen working on a real Homey (2026-10-03, phone): the selector,
a new monitor in Portuguese, and after deleting it and choosing Spanish a new monitor in Spanish. Not seen yet: the
"Same as Homey" choice (`homey.i18n.getLanguage()`; it falls back to English if it is missing) and the group form's
*Fill default wording* button with a chosen language.
For the next changelog (1.0.9): Activity and State monitors now start with wording in your language too, and a Default
message language setting with Portuguese. Still open: Polish (parked on purpose: only if someone who reads it turns up to check the wording), more languages only with
someone who reads them, and the Settings page's own text, which is English only.

### Starting threshold from Homey Insights: DONE 2026-10-04, to verify on the Homey

A new Activity monitor without a threshold reads the device's Insights log (last 24 h, then 7 days) for its starting
threshold instead of always 40 W, and keeps calibrating on its own readings (`_seedThresholdFromInsights`; HOWTO and SPEC
describe it). To check on the Homey: create one on a pump or fridge plug that has run for a day, and read the log for
`starting threshold ... from Homey Insights` (or `no Insights history to start from (...)`). Unverified assumptions, all
falling back to the default if wrong: the log is addressed as `homey:device:<id>` with the capability id, and the
resolution names `last24Hours` / `last7Days` are the ones Insights accepts (the reference app insights2csv uses the same
`getLogEntries` call). Possible next steps if it works: use it for Recalibrate threshold too, and to show first statistics on
day one.

### Text twins of the number tokens (`voltage_text`, `energy_text`, ...): PENDING, left for later (2026-10-27)

Why: a Flow number token always has a dot (a Homey rule), so a Timeline line built in the Flow shows `128.8` next to the app's own `128,8 V` in the
`message` token (seen on the real Homey with the voltage test). A string token with the unit and the chosen decimal mark would let a Flow write `Tensao: [voltage_text]`.
The number tokens stay as they are, for maths.

Proposed tokens and what they hold (the formatters are `formatFixed` in `lib/message-template.js` and `formatEnergy` in `lib/app/constants.js`, so the decimal-comma
setting applies; empty string when there is no reading):
- Voltage triggers: `voltage_text` (`128,8 V`); on Voltage returned to normal also `min_voltage_text`, `max_voltage_text`, `average_voltage_text`.
  1 decimal.
- Activity started: `power_text` (`1441 W`, 0 decimals). Activity finished and State finished: `energy_text` (below 1 kWh in Wh: `960 Wh`; from 1 kWh two
  decimals: `1,21 kWh`), `energy_today_text`, `average_power_text`, `max_power_text`, and `average_current_text` / `max_current_text` (1 decimal, `6,8 A`).
- Threshold calibrated: `threshold_text`, `standby_power_text`, `active_power_text` (`40 W`).
- Suggested first scope: voltage, energy and power only; current and calibration can wait.

Notes: the text is rounded, so it is for reading, not for maths (`energy_text` of `0.96` is `960 Wh`, not `0,96 kWh`; if always kWh is wanted, change
`formatEnergy` use here). To do: add the string tokens to the trigger JSON files, fill them where the trigger data is built (`lib/app/activity.js`, `state.js`,
`voltage.js`), a test with the comma on and off, and the token tables in TUTORIAL.md and HOWTO.md. Also from the same look at the Timeline: a Flow that uses the
`Device` token shows the Shelly's long name (`10.10.10.170 [shellypro3em-...]`), the `Monitor` token (`Fase A`) is shorter; that is a Flow choice, not the app.

### Settings touches, from the outside analyses: DONE 2026-10-22 (the Settings page stays in English on purpose)

A **⋯** menu for the less used row actions of the monitor lists (Edit and Messages stay on the row), a **Search device** box in the three Add forms, **Fill default
wording** on the Activity, State and Voltage message forms (the group form already had it; `/default-wording` now also returns the three monitor wordings) and empty
lists that say what to click. Event-log sentences that were fixed English (group back to normal, a member or a device gone from Homey, battery back to normal) now follow
the Default message language (`notificationMessages`). Not taken from the analyses: a creation wizard, a Dashboard tab, quick filters on the lists, moving the global
settings to a fourth tab, translating Settings or the widgets (not needed: only what the user reads as a notification or in the history has to be in their language).

### Setup Flow cards removed: DONE 2026-10-22

Eleven action cards are gone: `add_activity_monitor`, `add_state_monitor`, `add_voltage_monitor`, `add_availability_watchdog`, `create_state_group`,
`add_device_to_state_group`, `remove_activity_monitor`, `remove_state_monitor`, `remove_voltage_monitor`, `remove_availability_watchdog` and
`remove_device_from_state_group`. Monitors, watchdogs and groups are created, edited and removed in Settings (the Add forms are capability-first); nobody
builds a Flow that adds a monitor at 08:00. The app is in development with no users, so they were deleted, not marked `"deprecated": true` (four of them
already were). Kept on purpose: `update_activity_monitor` and `update_voltage_monitor` (a Flow can change a threshold by time of day), the `reset_*`
cards, `start_monitoring_device` / `stop_monitoring_device` (they create a manual monitor from a Flow) and every statistics card. The 56 -> 18 style
reductions suggested by an outside analysis were not followed beyond this: Activity and State triggers have different tokens (`label`), so they are not merged.
Cards left: 29 -> 18 actions, 16 triggers, 11 conditions.

2026-11-12, after a second outside review of the cards (only the developer uses the app, so cards were removed outright):
`is_active` + `is_state_active` -> `is_monitor_active`; the three `reset_*_monitor` -> `reset_monitor`; `is_voltage_normal` removed
(`voltage_is_state` Normal). New: `device_battery_ok` and `monitor_has_recent_reading`. Every filtered trigger offers "Any ..." first, every
event trigger carries `timestamp` and `time`, the group triggers carry the group name, and the cycle triggers and "Running longer than" take
State monitors. 43 cards: 17 triggers, 10 conditions, 16 actions. Not done: `export_data` stays (no other export yet), under- and overvoltage
stay two triggers. 2026-11-13: `activity_still_running_long` added (a timer at start + N x median, no polling Flow): 44 cards, 18 triggers.

### lib/history-db.js followed the PELS app (GPL-3.0): rewritten 2026-10-22, but the git history still has the old file

Found 2026-10-21 by comparing with `_reference/com.barelysufficient.pels-main/lib/store/userdataDatabase.ts` (PELS is GPL-3.0): the old `lib/history-db.js`
(and `lib/memory-guard.js`, removed 2026-10-21, see below) were close ports: same damaged-file result codes, same PRAGMA sequence, same quarantine of an
unusable file and comments that followed its wording. The credit comments naming PELS had been deleted on 2026-10-06, which hid the origin: do not hide it again.

What was done: `lib/history-db.js` was written again from a behaviour description (what it must do, not how), by an agent that was told not to read the old
file, its git history, `_reference` or anything about PELS (clean room: the assistant that wrote the description had read the PELS file, so it did not write the
code). Differences that show it is independent: it uses a different structure (a `setUp` step, a separate `quarantine`), a prefix for the kept file
(`damaged-<date>-<random>-<name>`, not a suffix), only the codes IOERR, CORRUPT and NOTADB (not FULL), `BEGIN IMMEDIATE` and its own comments. Checked by comparing the
text: one line of 70 equals the PELS file (`const db = new DatabaseSync(location);`, the API call itself); the eight lines equal to the old file are the
interface, the table SQL and `module.exports`. One comment that echoed a PELS phrase was reworded. The tests for it were loosened to describe behaviour only
(the kept damaged file is not at the original name and keeps its bytes) instead of the old naming.

What is still open:
- The public git history (pushed 2026-10-21) contains the old `lib/history-db.js` and `lib/memory-guard.js` under the MIT licence. Removing them from the
  current files does not remove them from the history, and rewriting a pushed history (force push) is not done lightly. Options: leave as is and accept the risk,
  write to the PELS author (GitHub issue) saying what happened and asking, or rewrite the history.
- Not compared with PELS: the incremental row writing in `lib/store/persistence.js` (`_syncSeries`) and the storage format. They are described as our own design.
- Whether to keep the MIT licence or go back to GPL-3.0 is not decided; with the files rewritten the MIT licence of the current code holds, but the history is what it is.

### Memory guard removed: DONE 2026-10-21

`lib/memory-guard.js` (a forced V8 `last-resort` collection on memory warnings, 90 s after start, every 10 minutes and after the device list read, with
`--expose-gc` switched on at run time) is gone, with its test. It was added to chase a crash that the SQLite history and the on-demand device list
then fixed, and its code was found to follow the PELS app's `heapReclaim.ts` closely (PELS is GPL-3.0; see the history-db item above). `app.js` now only logs the
`memwarn` and `cpuwarn` warnings. To watch over the next days: `Homey memory warning n/limit` lines in the log (the last run showed heap 15/70 MB).
If they come back, write the reclaim again from scratch (not from the PELS file) and measure it first.

### Energy cost removed from the app: DONE 2026-10-21

All of it: the price and currency in Settings (Energy cost), the `cost`, `cost_today`, `cost_text` and `cost_today_text` tokens of the
finished triggers, `total_cost(_text)` of Get activity statistics, the cost of Get standby ranking and Get daily digest, the **Cost today
exceeds an amount** trigger (`activity_cost_exceeded`), the **Set energy price** action, `lib/cost.js` and its docs. Why: apps made for
energy cost do it better, and how energy is bought varies too much between countries (spot,
bi-hourly, fixed, taxes inside the price) for Sentinels to cover. The kWh (`energy`, `energy_today`, `total_energy`, standby energy) stays,
so a Flow can still do its own maths. A Flow that used one of the removed cards or tokens shows it unavailable and must be edited by hand
(say so in the changelog); `%cost%` placeholders in saved message templates render as nothing. A price or currency an older version saved
is dropped at the next save. The older items below that talk about cost (Estimated cost, Variable energy price, `activity_cost_exceeded`)
are history. Reopen only if a real need shows up that kWh and a Flow cannot meet.

### Messages in the Default message language, round 2: DONE 2026-10-12

Availability triggers have a `message` token and the timeline entries, *Threshold calibrated* and `trend_summary` follow the language
(`notificationMessages` in locales; `_say` in monitor-admin). Added: Get daily digest, `usage_unusual_hour` condition. Still English only:
the Settings page (not needed: only the Flow messages and tokens have to be in Portuguese), the widgets, the group "back to normal" log line and the
diagnostic log lines. Pending from the suggestions: a sun-aware silence limit for solar inverters (see its own section above).

### Sun-aware silence limit for solar inverters (Deye, Hoymiles): pending, decided 2026-10-12 to leave for later

Inverters are silent all night, so today the answer is a longer limit per app (36 h in Settings > Availability > Apps), which also hides a
real daytime failure for a day and a half. The better rule counts silence only while the sun is up (or only outside a quiet window), so a
failure at noon shows after a few hours. It touches: `lib/availability-scan.js` and `watchdogVerdict` in `lib/availability.js` (silence minus
the quiet part), the store (`availabilityExclusions`, like `appHours`), the Apps list in Settings, and the client-side "Silent" badge in
`settings/settings.js` (it recomputes the silence itself, so it would need the same subtraction or a verdict from the server).
Two designs: (1) real sunrise/sunset from the Homey's location: needs the latitude and longitude, and it is not verified that they can be
read without a new permission (`homey:manager:geolocation`), which would weigh on the review; (2) a quiet window per app in local time
(for example 18:00-06:00): no location and no permission, but a fixed rule on the clock. Leaning to (2) first; (1) later if the
location is readable. A test per design: silence across midnight, across a DST change, a window that wraps, and a device last seen
inside the window.

### Not run for N hours + standby ranking: DONE 2026-10-12, to verify on the Homey

Condition `activity_not_run_for` (Activity and State monitors) and `get_standby_ranking` card + a Standby energy section in Settings
(`hoursSinceLastRun`, `standbyRanking` in lib/statistics.js). Standby energy needs a device that reports kWh; a monitor on `measure_power`
alone is not listed. A device that is offline reads as "not run" (nothing tells it from idle): pair the condition with the availability
check if that matters.

### Usage pattern: DONE 2026-10-07, to verify on the Homey

**Get usage pattern** card (busiest weekday and hour, day/night share, weekday name and a sentence in the Default message
language; `lib/usage-pattern.js`) and a **Pattern** view on Activity and State monitors in Settings (weekday x hour grid). Calculated from
the cycles already kept (a year), nothing stored. To check on the Homey: a monitor with a few weeks of cycles, the card in an
Advanced Flow, and that the weekday names come out in the chosen language (Intl with full locale data on the Homey's Node).
Not done: a pattern for Voltage monitors or for plain sensors (temperature) - those would read Homey Insights live (the
Widgetkeeper Insights Heatmap does it for any value); a "week" period is thin with few cycles.

### Rebuild history from Insights: DONE 2026-10-04, to verify on the Homey

Settings → Monitors → an Activity monitor has **Rebuild from Insights**: the live engine's rules are replayed over the
last 7 days of the device's Insights log (`lib/insights-replay.js`, `rebuildHistoryFromInsights` in `lib/app/activity.js`, route
`POST /monitors/:id/rebuild-history`) and the cycles, periods and totals are put in front of what the monitor recorded
itself, never overlapping it. Estimates (coarser readings, energy = integrated power), once per monitor until Reset
(`insightsBackfill` marks it; rows older than a week fold into daily summaries, so it could not be undone for a second run).
To check on the Homey: the log line `history rebuilt from Homey Insights (last7Days): N readings, ...` and whether the
cycle count looks like what the device really did. Unverified, as with the seed: the entries carry `t` (ISO time) and `v`,
and `last7Days` returns enough readings (how coarse they are decides how many short cycles are missed). Not done: state and
voltage monitors, longer windows (`last14Days`, `last31Days` if Insights accepts them: change `INSIGHTS_REBUILD_RESOLUTION`),
a rebuild that also fills a gap while the app was stopped.

### Binary Counter removed, and a capability-first Add form: DONE 2026-10-03 (not in a published version yet)

Binary Counter (the device-less tally) is gone: store, statistics, the seven Flow cards, the five API routes, the Settings
sub-tab, the widget branches and the tests; data an older version saved is dropped on load (tested). A Flow that used one of
its cards shows it unavailable and has to be edited by hand, so say so in the changelog. The Add activity / state / voltage
forms now go Capability, then Zone, then Device, each narrowing the next (Activity lists only power capabilities); checked in
a browser against a stand-in Homey with devices in several zones, not on a real Homey with ~200 devices yet.
For the next changelog (1.0.9), in this order: the Default message language (Portuguese included) and wording for Activity and
State monitors; the Add forms picking the capability first; **Binary Counter removed (its Flow cards stop working, edit those
Flows)**. Keep the text free of double quotes and apostrophes.

### Code-review findings of commit e25c760: fixed 2026-10-03

The `/code-review max` of 2026-09-28 was only a report; re-checked against the code on 2026-10-02 and fixed on
2026-10-03 (one commit per topic, each with tests where the code is testable):
- `activity_cost_exceeded`: the previous total is priced from the energy and rounded once (`_costBeforeCycle`)
  instead of `cost_today - cost`; the amount argument now has `min: 0.01` (0 could never fire).
- `voltage_phase_imbalance` is strictly "more than N %" (it was `>=`, so a 0 % limit was true for equal readings).
- Settings token colours and the Copy button's green "Copied!" now render (they lost to the `!important`
  `.container button` rules); the tokens that had a tooltip but no button (`%time%`, `%duration%`, `%energy_today%`,
  `%max_power%`, the currents, `%cost_text%`, `%cost_today_text%`, `%event_type%`) now have buttons in the forms.
- `resumeWithRetry` also checks `isStillWanted()` when an attempt succeeds (new `onAbandoned` hook unsubscribes it);
  a restarted group watch no longer has an older retry loop replacing it; `removeStateMonitor` unsubscribes the
  auxiliary capabilities too.
- Calibration "ready" has its own tooltip in Settings, the threshold analysis runs once per monitor per summary, and
  `loadAll` / `refreshLiveStatus` share one list fetch and render.

Kept on purpose: `voltage_phase_imbalance` still throws "Voltage monitor not found" when one of its monitors was
deleted, like every other Voltage condition card, so a broken Flow shows an error instead of reading as "no imbalance".
(Commit e25c760 bundling several topics against CONTRIBUTING is history, not code.)

To verify on the Homey for these: the token colours and the Copy button inside the real Homey settings page (they
looked right in a normal browser before and still failed there, so a browser is not proof), a Flow with
`activity_cost_exceeded` at an exact running total, and deleting a monitor or editing a group while its device is
unavailable (no leftover subscription, no duplicate "watching" log lines).

Done 2026-09-28 to 2026-10-02, to verify on the Homey: **Change device / Rename** on the Activity, State and Voltage
Edit forms (and that the new device's history starts clean while the old rows stay); Voltage messages with
**`%power%` / `%energy%`** on a combined meter (empty, not 0, on a device without power) and new Voltage monitors
starting with real default wording instead of blank (existing blank ones were left alone on purpose); Group
**Fill default wording** and new Voltage defaults in en/nl/de/fr/it/sv/no/es/da via `locales/` (superseded by the
Default message language section above, which no longer uses Homey's `__()`); the six **wireframe widget previews** (Sentinel's was redone on 2026-10-03, so all six match). Polish was drafted and pulled (flexion needs a native check).

## Pending (2026-09-20)

### To verify on the Homey (built and unit-tested, not yet seen running)
- **Deleted device under a monitor**: the red "Device missing" badge in Settings (after the hourly scan or ~8 min
  after a restart), no more `Not Found` retries in the log; the first log line after start (`Watching: ...`).
- **P25 / P75 tokens** of "Get activity statistics" (need 5 cycles) and the weekly trend "not enough data".
- **"Set energy price"** action from a Flow (change the price, then finish a cycle and read the cost).
- **Health widget**: add "Sentinels Health"; the four rows, the coloured lights, the overall pill and the names.
- **Energy cost**: set a price and `R$`, finish a cycle of a monitor with energy data, and see `cost` / `%cost_text%`
  in the message and the Flow tokens; **decimal comma** in Settings -> Monitors -> Message format.
- **Deleted group member**: delete a device that is in a group. The poll should stop failing with `Not Found`,
  the group should keep working, and after 3 polls (or with **Clean up** / **Remove now** in Edit) the device
  should leave the group with a line in the event log.
- **Groups by event**: turn a member of "Fontes" off and the mismatch trigger / timeline entry should come at
  once (log line `group mismatch detected ...`), and again on turning it back on; try a quick off / on / off.
  Watch the PSS after start: about one subscription per member device was added (the three groups have 25 members).
- Availability tab: scan tiles and filters, **Scan now**, **Ignore** / **Ignore app** / include again, the
  amber **Silent N d** badge, low battery badge, the "Watchdog defaults" form (incl. scan on/off + interval),
  the "Device no longer in Homey" section and its cleanup button.
- Flow: `device_problem_detected` (fires once per new problem, first scan is silent), `device_battery_low`,
  Homey timeline entries, "wait after app start" and the "must stay unavailable N s" delay with its recheck.
- Widgets: Watchdogs (filter tiles, zone, **Check now**, title / only-down settings), Overview
  "Show every monitor" + kind filter, Voltage, the fixed Sentinel header; dark mode of all of them.
- Older, still unchecked: the group **Check** button, Flow autocompletes, the "ignore unavailable" checkbox,
  monitor resume retry after a failed start.
- Check the amber badge on "Motion Sensor Despensa" (silent since 13/09): possibly a dead sensor, not a false alarm.

### To build
- **Reminder (2026-10-04): feasibility test of a Homey API key instead of the `homey:manager:api` permission.** The permission
  makes `homey app validate` warn (a more thorough review before publishing). An app cannot offer it as an optional mode: the
  permission is in the manifest, so either the app declares it or it does not, which means a second app or an app that always
  needs a key. The test: Settings fields for the key and the Homey address, and `lib/homey-device-gateway.js` using
  `HomeyAPI.createLocalAPI({ address, token })` when a key is set (else `createAppAPI` as now). A key created in the Homey Web App
  (Settings > API Keys) with read-only permissions. To find out first: how the app learns Homey's own address from inside, whether
  capability listeners and `insights.getLogEntries` work through a key, which permission names the key offers (the support
  article does not list them) and whether Athom accepts a published app that asks users for a key. Only if it works decide
  between a second app and replacing `createAppAPI`. The code only calls read methods (devices, zones, insights, system info, app
  usage, capability listeners); a test that fails on any write call was offered and not written yet.
- **Generate individual monitors** button on a Group (design in the section below; not started).
- **Ignore zone** in the Availability tab (the scan already honours excluded zones; only the button is missing).
- Widget settings editable after creation: Voltage (which monitors, period
  Day/Week/Month, view) and Overview (one list instead of five `monitorN` slots).
- Suggest the silence limit by device kind when adding a watchdog (battery sensor 24 h, mains plug 1 h).
- Scan option "silence only" per device (like a watchdog's `ignoreUnavailable`) instead of ignoring it entirely,
  and an `ignoreUnavailable` argument on the `add_availability_watchdog` Flow card.
- **Energy widget for the Shelly Pro**: live W, kWh today / week / month, top zone or consumers.
- More widgets: group members, running now, 24 h chart, compact badge; 365-day daily summaries / a "year" period.
- Sentinel Group virtual device (section below): the only view of a group in the web app.
- Docs are up to date as of 2026-10-03 (README, HOWTO, SPEC, CONTRIBUTING, and the new TUTORIAL with worked examples and expected
  tokens; SPEC has the Voltage tokens, the default wording by language and the retry rule). Translating flow card titles to NL / DE is low priority (Homey has no Portuguese).
- Tests do not cover the widgets or real Homey I/O. The Settings page is covered since 2026-10-22: `test/settings-page.test.js` runs it in jsdom
  (scripted session of `test/settings-harness/trace.js`, 72 steps, snapshot in `trace.snapshot.json`). That was the net for splitting `settings.js` into one script per part of the page (done 2026-11-08).

### Ideas collected 2026-09-24 (widgets, functions, analysis) - with the verdict of each

Order chosen: 1, 2, then 3, 4. Each was checked against what the app already keeps.

1. **"Home health" widget** (DONE 2026-09-24, to verify on the Homey: widget "Sentinels Health"): one card with the state of the house: devices with a problem
   (scan + watchdogs), monitors active now, voltage outside its band, groups in mismatch. Everything is in the
   store already (`_availabilityScan`, watchdogs, monitor `state`, `group.mismatchSince`), no API call.
2. **Estimated cost** (DONE 2026-09-24, to verify on the Homey: Settings -> Monitors -> Energy cost): a price per kWh (and currency symbol) in Settings; a `cost` token and
   `%cost%` in the message of finished cycles, and cost in the statistics tokens. Also feeds the Shelly Pro
   energy widget idea above.
3. **Top consumers / last cycles widget**: cycles already keep duration, energy and time; the day's energy per
   monitor is in `_statistics(monitor, 'day')`. Only for monitors that have energy data.
4. **Group status widget with live members**: the event-driven groups keep every member's value in memory
   (`_groupLive`), so a widget can show which member is out of place without any API call.
5. **Frequent / erratic cycling** trigger (pump or compressor turning on and off N times in M minutes): cycles
   have timestamps; needs a per-monitor limit, a new trigger and the fields in Settings.
6. **Baseline drift** (median duration / energy of the last 30 days against the 30 before, "maintenance
   suggested"): cycles are kept 365 days, so the data exists; only useful after about 60 days, and prone to
   false alarms, so later.
7. **Weekly house summary as text** (Flow action): `generate_text_report` exists but is per monitor or group and in
   English; a house-wide one needs a template the user writes, like the messages.
8. **MTBF per watchdog** ("goes offline on average every 14 days"): needs a short history of outages per device
   (last ~50 start/end pairs, tiny). **Availability sparkline** needs the same history; do them together.
9. Not now: **virtual summary devices** (driver work, memory, and groups are state-based, not power);
   **voltage drop / device offline correlation** (speculative, would invent links).
- Performance notes from the same review are already how the app works: calculations in memory with saves
  batched every 15 s and only changed history rows written to SQLite; widgets read the app's 5 s cache and
  pause when not on screen.

### Variable energy price (asked 2026-09-26): superseded, cost was removed entirely on 2026-10-21

Today one flat price per kWh (Settings -> Monitors -> Energy cost); with no price the cost tokens are 0 and the
texts empty, and `energy` (kWh) is always there for a Flow that does its own maths.
- **"Set energy price" Flow action** (DONE 2026-09-27, to verify on the Homey): a card that changes the price (and optionally the currency),
  so the user's own Flows handle time-of-use (18:00 set 1.20, 21:00 set 0.60) or a dynamic-tariff app's trigger.
  A cycle is priced at the price in force when it ends (a cycle that crosses a change is priced whole at the end
  price); say so in the card hint and HOWTO. No new permission.
- **Price schedule inside the app: ARCHIVED, decided 2026-10-21, not planned.** Price bands by weekday and hour (the
  Brazilian Tarifa Branca, European peak / off-peak), spot or day-ahead prices, and costs summed band by band. Reasons: apps
  made for energy cost already do it well, and how energy is bought varies too much between
  countries (spot markets, bi-hourly, fixed, taxes and fees inside the price) for one editor in Settings to cover. Sentinels keeps
  what it has, on purpose small: one price per kWh, the `set_energy_price` card for a Flow that follows a tariff, the cost tokens
  and `energy` (kWh) for a Flow that does its own maths. Reopen only if a real need shows up that those cannot meet.
  Related and left alone: a ranking or report over a past period uses the price of today, not the price at the time.

Round of 2026-09-27: trend baseline floor, P25/P75 tokens, "Set energy price", cleanup of monitors of deleted
devices and the startup summary line are DONE (to verify on the Homey). Next: 4) Ignore zone, Generate individual
monitors, 5) top consumers / last cycles widget and the group members widget.

### Edit forms can't change a monitor's device or name (found live, 2026-09-28) — DONE

Swapping the Shelly 3EM's driver gave it a new Homey device id; the three Voltage monitors pointed at the
old one, which is now permanently gone (`deviceMissing`). There was no way to repoint an existing monitor at
a different device, or even just fix a typo in its name, without deleting it and recreating it from scratch
— which starts its history over (the old monitor's SQLite rows are orphaned, not carried across). The user
hit both in the same session: a typo in "Voltagem B" and the device swap both meant delete + recreate.

- **Change device**: the Edit form of an Activity/State/Voltage monitor now repoints `deviceId`/`deviceName`
  to a newly picked device (same capability required), keeping the monitor's id, history and settings.
- **Rename**: all three Edit forms now accept a `name`, validated the same way `updateGroup` already rejects
  a blank name.

Binary Counter was removed on 2026-10-03 (see the section on that near the top).

### Round of 2026-09-27 (part 2): UX polish + two new Flow cards, checked against two AI reviews

Done:
- Token buttons in every "Message wording" form now show a category color (Identification/Time/Energy/
  Power/Cost/Count) and a hover tooltip (type + example); a "Copy" button next to each live preview copies
  the current rendered example. The %cost_text%/%time% tokens added earlier are covered by the preview data.
- Calibrating monitors show progress in Settings (samples collected, and once enough exist without a clear
  split, the closest standby/active split observed) instead of a bare spinner — `calibrationProgress()` in
  lib/statistics.js. A monitor with no completed cycle yet says so instead of showing blank stats.
- New trigger **activity_cost_exceeded** ("Cost today exceeds an amount"): fires once per amount per day,
  reusing the finished-cycle's own cost_today/cost — no new stored state (see SPEC "Cost threshold trigger").
- New condition **voltage_phase_imbalance** ("Two voltage monitors are more than N% apart"): compares two
  existing Voltage monitors' current readings; no new monitor type (see SPEC "Voltage phase imbalance").

Rejected from the "onboarding" review (Manus): a guided wizard and a device-scenario library are real
improvements but large and better suited once the app has real first-time users (i.e. after publishing);
"basic" (token-free) action-card variants for Standard Flow contradict the decision already in SPEC section
7; several "new" high-level Flow cards it proposed already exist (activity_cycle_unusually_long,
device_problem_detected + the scan, group_mismatch_detected/matched_again, now live).

Rejected from the "statistics" review (a second AI pass): a whole new monitor type per idea (duration
anomaly, "stuck state", incomplete cycle, standby monitor, daily cost monitor, phase imbalance monitor) —
cheaper as conditions/triggers on the monitors that already exist, which is what got built here for the two
that were genuinely new (cost, phase imbalance). A completion-time forecast and a MAD-based anomaly score
were declined (same reasoning as the earlier rejection of z-scores on small cycle counts).

### To verify on the Homey (built and unit-tested, not yet seen running)
- **Token tooltips/colors + Copy button** in a "Message wording" form; **calibration progress** on a monitor
  still calibrating (or freshly created with no history).
- **activity_cost_exceeded**: set a price, set two Flows on the same monitor with different amounts, let a
  cycle push past one of them — only that one should fire, once, and re-arm the next day.
- **voltage_phase_imbalance**: two Voltage monitors with a real reading gap.

### Statistics and reliability ideas (review of 2026-09-27), checked against the code

Worth doing, cheap:
- (DONE 2026-09-27) **Floor on the weekly trend baseline.** `weeklyTrend` in `lib/statistics.js` only checks `baseline !== 0`, so a
  previous week with 1 cycle against 3 now reads +200 %. Require a minimum baseline (about 3 cycles, or a
  small amount of energy) and otherwise say "not enough data".
- (DONE 2026-09-27) **P25 / P75 of cycle duration and energy** as extra tokens of `get_activity_statistics` (the cycle list is
  already there), so the spread is visible and not only the median.
- (DONE 2026-09-27; monitors are flagged and stop retrying, never deleted automatically) **Clean up monitors of
  deleted devices** (Activity / State / Voltage kept retrying with `Not Found`). Also a one-line **startup summary** in the log (monitors by kind, group
  subscriptions, scan size) so a pasted log says at once what is running.
- **Real mismatch time for groups**: with live events the time between the transitions can be accumulated
  exactly, instead of the 5-minute poll estimate.
- Already listed above and still valid: **Ignore zone** button, **Generate individual monitors**, widget
  settings editable after adding (Voltage, Overview), erratic cycling and baseline drift triggers.

Later, with care:
- **Optional recalibration** of the activity threshold: today it calibrates once (`calibrating` goes false, and
  also when the user types a threshold). Re-running `analyzeThreshold` every N days would have to apply only a
  clearly different result, and never overwrite a value the user set by hand (needs a `userSetThreshold` flag).
- **Median over a recent window** (14-30 days) as a separate token, to notice a change of behaviour.
- **Show the `analyzeThreshold` result in Settings** (reason, low / high observed) instead of only in the log.
- Duration-weighted average power as an extra token; `energy_quality: partial` when a gap over 4 h falls inside
  the period; a daily average voltage kept in the daily summaries.

Not needed: `activity_cycle_unusually_long` already exists (duration above a multiple of the median), so a "long
cycle" anomaly is done; a statistics library, standard deviation / z-score on few cycles and k-means stay out.

### Housekeeping
- Push the commits and the tags (`git push --follow-tags`): as of 2026-10-02 `main` is 10 commits ahead of
  `origin/main`, and the only local tags are v1.0.1, v1.0.2 and v1.0.4 (no v1.0.5 / v1.0.6 / v1.0.7).
- 1.0.7 is bumped and has a real changelog, but is not published yet (1.0.6 already is). Keep
  `.homeychangelog.json` free of double quotes and apostrophes: the CLI's own commit breaks on them (the 1.0.7
  text had some, removed 2026-10-02).
- The post-commit hook (build stamp) is reinstalled on a fresh clone with `npm run hooks`; GitHub Actions CI
  (`.github/workflows/ci.yml`: tests on Node 22 and 24 + `homey app validate`) runs on every push once pushed.
- Ask the Athom forum whether apps will move to Node 24 (no way to select the Node version from the app; v22.23 now).
- (Done, removed from the list: the throwaway `memprobe` app is gone; monitors of a deleted device are now flagged
  `deviceMissing` and stop retrying, see the 2026-09-27 round.)

### Interface in Homey's languages: Flow cards and Settings DONE 2026-11-16, widget content PENDING
The Flow cards, widget names and widget settings come in en, nl, de, fr, it, es, sv, no and da (Homey has no
Portuguese; the messages the app writes still offer Portuguese). `test/manifest-i18n.test.js` fails on a text added
in English only. The "Any ..." choices use `locales/<lang>.json` (`anyChoice`) through `homey.__`. Machine-quality
translations: a native check is welcome. The Settings page translates its English text through `t()` and
`settings/i18n-strings.js` (English text -> translation per language; `test/settings-i18n.test.js` fails on a text without
all 8). Still English: the text inside the widgets.

### Decided against
- Electricity cost in Sentinels, in any form (2026-10-21): see "Energy cost removed" above.
- Calculated or estimated energy (power x time) for a device without `meter_power` (2026-11-16): if it cannot be
  measured, the app does not guess. Energy stays measured only.
- Watchdog opt-out by default was replaced by the scan with sane defaults; a device-class adaptive threshold
  (median of report intervals) was judged fragile for sensors that only report on change.
- Statistics library (nothing beyond mean / median / percentile is needed), per-device matrix in Groups,
  "action fires an internal trigger" for Standard Flow (a trigger cannot return values to the calling Flow),
  `cumulative` / energy sign convention (the app exposes no capabilities), a virtual status
  device with four counters (the widget covers it).

## Settings — Activity/State Monitor missing "Edit" — DONE (2026-09-13)

Both now have an **Edit** action, matching Voltage's. Activity: threshold/continuity/min-
confirmation, via new `updateActivityMonitorSettings()` shared with the `update_activity_monitor`
Flow card. State: true/false labels + `activeValues`, via reusing `_createStateMonitor`'s
existing update-in-place path (no new store method needed). Binary Counter needed nothing —
its only configurable field is the message, already covered by "Message".

## Group per-device breakdown — decided against (2026-09-13), do NOT build

Considered a per-device-per-day matrix inside State Group (`{date, checkCount, perDevice:
{deviceId: seconds}}`) to answer "which door stayed open longest" without needing a State
Monitor per device. Confirmed safe on data volume (day-bound like every dailySummaries[],
capped at 90 rows, nothing like the per-sample growth that caused the earlier memory crash) —
but rejected anyway, on UX/architecture grounds, not a technical one:

- The 5-minute poll (`GROUP_POLL_INTERVAL_MS`) creates a real blind spot — a door open 3
  minutes between two polls would show as "0 seconds" mismatched. A number that's silently
  wrong reads as the app being broken, worse than not showing a number at all. Same failure
  mode already seen this session with the "120 Wh vs 357 W" mislabeled-stat confusion.
- Mixing an approximate poll-based per-device stat into Group blurs the role split the rest of
  the app already keeps clean: State Monitor/Binary Counter = event-driven, exact, per-device;
  State Group = on-demand collective snapshot. Group should stay purely aggregate.

**Instead: add a "Generate individual monitors" button to the Group's Settings row/detail.**
One click calls `_createStateMonitor` once per device in the group — reuses the accurate,
event-driven engine instead of building a parallel approximate one. Capability needs no
prompting: it's already known from each member (`memberSource(group, member)`
— `alarm_contact`/`alarm_open`/`garagedoor_closed`/`onoff`). Only needs sensible true/false label defaults
per group type (e.g. contact → "Open"/"Closed"; a garage door → careful with its
inverted polarity, since a State Monitor's boolean is the raw capability value, not the group's
inverted "expected" framing — label garage's raw `garagedoor_closed` as true="Closed"/
false="Open", not the other way round). Not started.

## Error reporting (@drenso/homey-log / Sentry) — considered, deferred (2026-09-13)

Solves a real, already-lived problem: this session's memory/CPU crashes were
only ever caught because someone was watching `homey app run -r`'s live terminal — with the app
actually published, a silent crash would go completely unnoticed. Checked and it's lightweight
(235 KB, 5 files, ISC-licensed — doesn't appear to bundle the full `@sentry/node` SDK, which
alone is 2.7 MB) and not competing with any hypothetical-future-need dependency (unlike
`simple-statistics`/`dayjs`/`p-limit`, this addresses something that has genuinely happened).

Deferred anyway, on the user's own call: it reports to Sentry (sentry.io), a third-party
commercial SaaS (Functional Software, Inc.) — free tier with limits, not self-contained
infrastructure. The library itself is open source (ISC); the destination service isn't. Revisit
once the app is actually published and being used by real people, not just local testing —
that's when unattended-crash visibility starts to matter.

## Virtual device for state groups ("Sentinel Group") - deferred (2026-09-19)

Widgets do not work in the Homey web/PC app, so a native device tile is the only view of a group
that works everywhere. Design settled in conversation, not started:

- Read-only, like the Linked Switch (gpm.linked.switches): dynamic `subdevice_state.N` capabilities
  (`string`, `uiComponent: "sensor"`, `setable: false`), title = member name via `setCapabilityOptions`,
  up to 10 slots + a summary text beyond that; plus `alarm_generic` (mismatch) and a mismatch count.
- Member picker as a pair view:
  tabs "Pick devices" / "Use a zone", cards grouped by zone, "include sub-zones", a "N of M support X"
  summary, groups of 1 device allowed, a repair view to edit later. Zones resolve dynamically
  (a zone includes its descendant zones).
- The device references a `groupId` in the store (pairing creates the group), so the group Flow cards,
  the Settings page and the device share one source; state comes from the existing `_pollGroups`.
- Costs: about 0.6 MB heap per device (estimate), custom pair-view HTML (styles must be scoped to a root id,
  `homey app validate` cannot check views), 10-slot limit, unavailable-device handling on group delete.
- Prerequisite: the memory work first (this adds fixed memory).
