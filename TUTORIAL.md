# Sentinels — Tutorial: worked examples and the tokens you get back

[HOWTO.md](HOWTO.md) says which card to use for what. This file shows **what actually comes out**: for each
kind of monitor, a small example, the Flow to build, and the tokens and messages you should see. The numbers
were produced by running the app's own engine and message code on the sample readings described in each
example, so they are what a real device with those readings gives; yours will differ in the details.

Names used below (all invented): a well pump **"Bomba do poço"** on an energy meter, a door sensor
**"Porta da frente"**, a three-phase meter with a monitor per phase (**"Voltagem Fase A"**), a group
**"Portas e janelas"**, a rain sensor **"Rain"** and two thermometers, **"Fridge"** and **"Freezer"**.

## 0. Reading tokens: four rules

1. **Where a token shows up.** A *trigger* card (Activity finished, Group mismatch detected, ...) hands its
   tokens to every card after it in the Flow. An *action* card that returns tokens (Get activity statistics,
   Check state group, ...) only shows them in Homey's **Advanced Flow** editor — a platform limit. The
   `message` token on a trigger is the sentence already built from the monitor's template (Settings →
   Monitors → Edit messages); use it when you do not want to rebuild the sentence in every Flow.
2. **Numbers are rounded to three decimals** when they leave the app (`3.92`, not `3.9199999999999997`). Whole
   numbers are left alone. The same rounding is used inside messages, so a token and the same value in a
   message always agree.
3. **`timestamp` is UTC, `time` is local.** `timestamp` is an ISO string for scripts
   (`2026-10-03T14:02:00.000Z`); `time` is the same moment in your time zone and readable
   (`2026-10-03 11:02:00`). Use `time` in a Timeline entry. A few triggers (Activity finished, Voltage returned to normal) carry only `time`.
4. **No data is 0 or empty, never missing.** Homey rejects an empty number token, so a number with no value
   is `0` and a text token is an empty string. Inside a
   message template, a placeholder with no value (for example `%power%` on a voltage monitor whose device has
   no power capability) renders as nothing.

## 1. A pump: Activity Monitor

**Set up.** Settings → Monitors → Activity → **Add activity monitor** (device: the energy meter, threshold 50 W — or
leave it blank and let it calibrate). Then two Flows: **Activity started** → *Create a Timeline notification*
with the `Message` token, and **Activity finished** → another one.

**Sample run.** The meter reads 3 W (idle), then 1480 W for 38 minutes while its energy counter climbs by
about 0.96 kWh, then 3 W again.

**Activity started** — tokens, at the moment power crosses the threshold:

| Token | Value | Notes |
|---|---|---|
| `device` | `Poço Energy Meter` | the device's own name |
| `monitor` | `Bomba do poço` | the monitor's name |
| `power` | `1480` | W at that reading |
| `timestamp` | `2026-10-03T14:02:00.000Z` | UTC, for scripts |
| `time` | `2026-10-03 11:02:00` | local, for people |
| `message` | `Bomba do poço turned on (1480 W)` | default template |

**Activity finished** — tokens, when it drops back under the threshold:

| Token | Value | Notes |
|---|---|---|
| `duration` | `2280` | seconds |
| `duration_human` | `38 min` | |
| `energy` | `0.96` | kWh of this cycle, always kWh (a small cycle shows `0.07`, not `70 Wh`) |
| `energy_today` | `0.96` | kWh of today, **including** this cycle |
| `count` | `1` | cycles today, including this one |
| `average_power` / `max_power` | `1480` / `1480` | W while active |
| `average_current` / `max_current` | `0` / `0` | A; `0` when the device reports no current |
| `time` | `2026-10-03 11:40:00` | local |
| `message` | `Bomba do poço turned off - 38 min, 0.96 kWh (1 today)` | default template |

**Your own wording.** Settings → Monitors → Activity → *Edit messages*; tap a token button to insert it.
`%count:vez|vezes%` picks the first word when the count is exactly 1:

```
%monitor% desligou - %duration_human%, %energy% kWh (%count% %count:vez|vezes% hoje)
→ Bomba do poço desligou - 38 min, 0.96 kWh (1 vez hoje)
```

**Building the sentence in the Flow instead** (what the Timeline entry in the example Flow does): a
notification text of `[Message] [Cycles today] vezes hoje. [Duration] consumo [Energy today (kWh)]` gives

```
Bomba do poço turned off - 38 min, 0.96 kWh (1 today) 1 vezes hoje. 38 min consumo 0.96
```

The last number is `0.96` and not a long string of decimals because of the rounding rule above.

## 2. Statistics: Get activity statistics

**Set up.** An Advanced Flow with **Get activity statistics** (monitor, period `today`) — for example on a
Timeline trigger at 22:00. Six cycles of 38, 47, 41, 52, 44 and 39 minutes with about 1 kWh each:

| Token | Value | Notes |
|---|---|---|
| `cycle_count` | `6` | |
| `active_duration` | `16020` | seconds active (4 h 27 min) |
| `total_energy` | `6.577` | kWh |
| `average_power` / `max_power` | `1480` / `1480` | W while active |
| `median_duration` | `2610` | seconds |
| `median_duration_human` | `44 min` | the median of an even count is the middle pair's average (43.5 min) |
| `p25_duration_human` / `p75_duration_human` | `41 min` / `47 min` | the spread around the median |
| `median_energy` / `p25_energy` / `p75_energy` | `1.071` / `0.995` / `1.165` | kWh per cycle |
| `trend_summary` | `This week vs. previous: activity no prior baseline, cycles no prior baseline, energy no prior baseline.` | |

The median and percentiles need at least **5 cycles**, otherwise they are `0` / empty. The week-over-week
trend needs at least **3 cycles in the previous week**; until then it says "no prior baseline" instead of a
misleading `+200 %`. A period with no cycles gives `0` for every number.

**When is it used? Get usage pattern.** Same monitor, a period of `Last 30 days`. Five cycles of one hour each:
three on a Saturday starting at 18:00, 18:10 and 18:20, one on a Monday at 08:00 and one on a Monday at 23:00.

| Token | Value | Meaning |
|---|---|---|
| `enough_data` | `true` | at least 5 cycles in the period |
| `cycle_count` | `5` | cycles looked at |
| `busiest_weekday` | `Saturday` (`sábado` with *Português*) | in the Default message language |
| `busiest_weekday_number` | `6` | 1 = Monday ... 7 = Sunday, so a Flow can map it to its own words |
| `busiest_weekday_percent` | `60` | 3 of 5 cycles |
| `busiest_hour` / `busiest_hour_label` | `18` / `18:00-19:00` | the hour with most cycles started |
| `day_percent` / `night_percent` | `80` / `20` | of the time on: 4 h of 5 h fall between 06:00 and 22:00 |
| `message` | `Dia de maior uso de Bomba: sábado (60% do uso), horário de pico 18:00-19:00; 80% do tempo ligado é entre 06:00 e 22:00.` | with *Português* chosen |

With a device that reports energy and power (the cycle carries its kWh and its average watts), the card also gives
`energy_total`, `peak_power_hour`, `peak_power_hour_label` and `peak_power`. Four one-hour cycles on Monday to Thursday at
08:00 (0.3 kWh, 300 W each) and one on Friday at 19:00 (2 kWh, 2000 W) give `energy_total` `3.2`, `peak_power_hour` `19`,
`peak_power_hour_label` `19:00-20:00` and `peak_power` `2000`. Without an energy reading `energy_total` is `0`; without
power, `peak_power_hour` is `-1`. The energy and power of a cycle are shared out over the hours it covers by time.

With fewer than 5 cycles `enough_data` is `false`, the weekday and hour are empty (`busiest_weekday_number` `0`,
`busiest_hour` `-1`, the percentages `0`) and the message says how many are missing, for example
`Bomba: ainda não há ciclos suficientes para ver um padrão (2 de 5).` Settings → Monitors → **Pattern** draws the
same weekday-by-hour grid, with cycles started, time on, energy (kWh) or average power (W) to choose from.

## 3. A door: State Monitor

**Set up.** Settings → Monitors → State → **Add state monitor** (device: the door sensor, labels `Open` / `Closed`). Both directions are
tracked; the labels are only for reading.

| Moment | Card | Tokens |
|---|---|---|
| door opens | **State session started** | `label` = `Open`, `time`, `timestamp`, `message` = `Porta da frente is now Open` |
| door closes 12 minutes later | **State session finished** | `label` = `Closed`, `duration` = `720`, `duration_human` = `12 min`, `count` = `1`, `message` = `Porta da frente is now Closed (1 today)` |

If the sensor's device also reports power or energy, those tokens are filled in too; otherwise they are `0`.
**Get state statistics** gives `cycle_count`, `true_duration` / `false_duration` (seconds), their labels,
the median and percentiles and the trend, with the same rules as section 2.

### Rain: the same monitor, another type of sensor

**Set up.** **Add state monitor**, device: the rain sensor. *Type of sensor* is already on rain, so the labels (`Raining` / `Dry`)
and both messages are filled in, in your *Default message language*. The other types are open / closed, on / off and your own words.

**Sample run.** It rains from 11:00 to 11:25 and from 13:00 to 14:20.

| Moment | Card | Tokens |
|---|---|---|
| 11:00 | **State session started** | `label` = `Raining`, `message` = `It started raining (Rain)` |
| 11:25 | **State session finished** | `label` = `Dry`, `duration` = `1500`, `duration_human` = `25 min`, `count` = `1`, `message` = `It stopped raining after 25 min (1 today)` |
| 14:20 | **State session finished** | `duration` = `4800`, `duration_human` = `1 h 20 min`, `count` = `2`, `message` = `It stopped raining after 1 h 20 min (2 today)` |

With *Português* the last message is `Parou de chover depois de 1 h 20 min (2 hoje)`.

**How much did it rain today?** **Get state statistics** (Advanced Flow), period `today`: `cycle_count` = `2` and `true_duration` = `6300`
seconds, which is 1 h 45 min. It counts time, not millimetres.

**One rain with short pauses.** Under **More options**, *Join pauses of up to this many minutes* set to `20` counts rain that stops for ten minutes
and starts again once. *It stopped raining* then comes 20 minutes after the real end; `duration` still ends when the sensor dried.

## 4. Voltage: one monitor per phase

**Set up.** Settings → Monitors → Voltage → **Add voltage monitor** (device: the meter, capability `Voltage Phase A`). The range depends on
what that reading is: `108`–`132` V for a 120 V phase-to-neutral reading, `198`–`242` V for a 220 V one. The
examples below use a 120 V phase.

**Sample readings.** 119.8, 118.1 (normal), then 104.3 and 106.9 (low), then back to 118.4 and 119.0.

| Moment | Card | Tokens |
|---|---|---|
| first reading under 108 | **Undervoltage detected** | `voltage` = `104.3`, `time`, `timestamp`, `message` = `Voltagem Fase A is in undervoltage - 104.3 V.` |
| reading back in range, once it holds | **Voltage returned to normal** | `event_type` = `UNDERVOLTAGE`, `duration` = `300`, `duration_human` = `5 min`, `voltage` = `118.4`, `min_voltage` = `104.3`, `max_voltage` = `106.9`, `average_voltage` = `105.6`, `time`, `message` = `Voltagem Fase A normalized after 5 min (min 104.3 V, max 106.9 V).` |

A long excursion is **one** incident: one "detected" when it starts and one "returned to normal" when it
ends, with the whole episode's range. In "returned to normal", `min_voltage` / `max_voltage` / `average_voltage`
describe the **episode** (the bad readings), not the readings around it. Returning to normal waits for the
reading to stay in range for the monitor's stabilization window before closing the episode.

**One Flow for the three phases.** Type `Phase A, Phase B, Phase C` in the card and pick that line, or choose **Any voltage monitor in Sentinels** in the card instead of a phase. An Advanced Flow with three
triggers then covers every phase, and any voltage monitor you add later:

| When | Then: *Create a Timeline notification* |
|---|---|
| **Overvoltage detected** · Any voltage monitor in Sentinels | `⚡ [Message] ([Time])` |
| **Undervoltage detected** · Any voltage monitor in Sentinels | `🔻 [Message] ([Time])` |
| **Voltage returned to normal** · Any voltage monitor in Sentinels | `✅ [Message]` |

The message starts with the monitor's name, so you still see which phase it was. The Flow runs once per monitor: two phases out of
range give two notifications. *Any* only means every monitor of that kind; for two phases out of three, use one trigger per phase,
each with its own notification.

**Power and energy in a voltage message.** If the same device also reports power (and energy), a voltage
message can use `%power%` and `%energy%` — useful on a combined energy meter:

```
%monitor%: %voltage% V while the pump draws %power% W
→ Voltagem Fase A: 104.3 V while the pump draws 1480 W
```

On a device without a power capability the same template reads `Voltagem Fase A: 104.3 V while the pump
draws  W` (the placeholder renders as nothing, not `0`). These two are available inside message templates;
they are not separate Flow tokens on the voltage triggers.

**What a meter reads.** A three-phase meter such as a Shelly 3EM has one current clamp (CT) on each phase and
measures every phase against neutral, so its three voltages are the same kind of reading (on a 120 V
installation, about 120 V each). A device without a CT reads whatever it is wired to: phase-to-neutral
(about 120 V) or phase-to-phase (about 220 V). Only compare monitors that read the same thing: phase-neutral
with phase-neutral, or phase-phase with phase-phase. Comparing a 120 V reading with a 220 V one shows a large
"imbalance" that is only the wiring.

**Comparing two phases.** The condition *Two voltage monitors are more than N% apart* uses
|A − B| / ((A + B) / 2) × 100 of the two current readings. With *Fase A* and *Fase B* on the same meter
(phase-neutral):

| Fase A | Fase B | Imbalance | "more than 5 %" | "more than 10 %" | "more than 0 %" |
|---|---|---|---|---|---|
| 118.0 V | 124.5 V | `5.4 %` | true | false | true |
| 120.0 V | 120.0 V | `0 %` | false | false | false |
| 118.0 V | (no reading yet) | — | false | false | false |
| 120.0 V (phase-neutral) | 220.0 V (phase-phase) | `58.8 %` | true | true | true |

The last row is the mistake to avoid: two different kinds of reading, so the number means nothing.

"More than" is strict, so identical readings are never "more than 0 %" apart.

## 5. Temperature: a fridge and a freezer

**Set up.** Settings → Monitors → Temperature → **Add temperature monitor**, once per thermometer. A minimum, a maximum, both or none: here only a
maximum, `8` °C for the fridge and `-12` °C for the freezer. The two times keep their defaults: alert after `30` minutes outside,
"no reading" after `180` minutes.

**The fridge.** Readings: 4.2 °C at 10:00, 9.1 at 10:20 (door open), 5 at 10:30, then 8.6 at 11:00, 10.2 at 11:15, 11.4 at 11:30, 7.4 at
12:00 and 5 at 12:30.

| Moment | Card | Tokens |
|---|---|---|
| 10:20 | none | above 8 °C for only 10 minutes, so no alert |
| 11:30 | **Temperature out of range** | `event_type` = `TOO_WARM`, `temperature` = `11.4`, `limit` = `8`, `duration` = `1800`, `duration_human` = `30 min`, `message` = `Fridge is too warm - 11.4 °C (limit 8 °C).` |
| 12:00 | **Temperature returned to normal** | `event_type` = `TOO_WARM`, `temperature` = `7.4`, `min_temperature` = `8.6`, `max_temperature` = `11.4`, `duration` = `3600`, `duration_human` = `1 h 0 min`, `message` = `Fridge is back to normal after 1 h 0 min (8.6 to 11.4 °C).` |

The duration counts from the first reading outside (11:00), not from the alert. `min_temperature` and `max_temperature` describe the
readings outside the limit.

**Get temperature statistics** (Advanced Flow), period `today`, at 13:00: `average_temperature` = `7.807`, `min_temperature` = `4.2`,
`max_temperature` = `11.4`, `too_warm_count` = `1`, `too_cold_count` = `0`, `outside_duration` = `4200`. That is 70 minutes: the alert's hour
plus the 10 minutes of the open door, which count as time outside but not as an alert. The average is weighted by time.

**The freezer, and a sensor that goes quiet.** A thermometer can stop sending readings. Here: -18.4 °C at
10:00 and -18.1 at 10:30, then nothing.

| Moment | Card | Tokens |
|---|---|---|
| 13:31 | **Temperature sensor stopped reporting** | `temperature` = `-18.1`, `last_reading` = `2026-12-20 10:30:00`, `duration_human` = `3 h 1 min`, `message` = `Freezer has sent no reading for 3 h 1 min (last: -18.1 °C). Check the sensor's battery.` |

From then on the monitor shows *No reading*: the old value starts no alert, and the silent hours are in no statistic.

**One Flow for all of them, on your phone.** An Advanced Flow with **Any temperature monitor in Sentinels** in the three triggers:

| When | Then: *Send a push notification* |
|---|---|
| **Temperature out of range** | `🌡️ [Message]` |
| **Temperature returned to normal** | `✅ [Message]` |
| **Temperature sensor stopped reporting** | `🔋 [Message]` |

**A water tank and its pump.** Settings → Monitors → Range → **Add range monitor**, on the level sensor. Leave the limits empty to keep
only the history, or set a minimum of `30` to hear of a tank that is not filling. Under **What changes this value?** choose the
pump's Activity monitor. After its first run the list shows, for example, `When Pump starts: usually 47 %` and `When Pump stops: usually 80 %`:
the middle value of its last 20 runs. The level at the stop is read 5 minutes later, because the water moves while it is filling.
**Get range statistics** gives the same two as `usual_start_value` and `usual_stop_value`, with the number of runs in `run_count`
(both are `0` until a run was seen).

**The pump runs and the tank does not fill.** After 5 runs the list says `Pump usually raises it by 33 % in 30 min`. The next time it runs
for 30 minutes and the level only goes from 46 to 46.5 %:

| Card | Tokens |
|---|---|
| **Appliance not changing the value as usual** | `source` = `Pump`, `value` = `46.5`, `change` = `0.5`, `usual_change` = `33`, `duration` = `1800`, `message` = `Pump has been on for 30 min, but Water tank did not change as usual (now 46.5 %).` |

A room works the same way with a Temperature monitor: choose the air conditioner itself, and **Appliance not heating or cooling as usual** tells you
that it is on and the room stays warm.

**What the kitchen uses.** Settings → Monitors → Zone → **Add zone monitor**, zone `Kitchen`. Tick the plugs and the thermometer, and set a limit
of `6` kWh per day. When the refrigerator is on a plug and also in its own app, tick only one of the two. The first time the total passes
the limit that day:

| Card | Tokens |
|---|---|
| **Zone used more energy than its limit** | `energy` = `6.02`, `limit` = `6`, `largest_device` = `Oven`, `largest_energy` = `2.6`, `message` = `Kitchen has used 6.02 kWh today, above 6 kWh. Most: Oven (2.6 kWh).` |

## 6. Groups: are all the doors closed?

**Set up.** Settings → Groups → new group **"Portas e janelas"**, type *Doors, windows and garage doors*, expected
*closed*, three devices. Then **Group mismatch detected** / **Group matched again** triggers, the condition
*has a mismatch*, and **Check state group** (Advanced Flow) for an on-demand reading.

The three message boxes are the sentence for 0, 1 and several mismatches. *Fill default wording for this
type* fills them in the *Default message language* chosen under Settings → Monitors → Message format (Same as
Homey, English, Português, Nederlands, Deutsch, Français, Italiano, Svenska, Norsk, Español or Dansk; Homey's
own language when it is left on *Same as Homey*, English if the app has no wording for it), and only when you
click it, never over text you wrote. The same language is what a **new** Activity, State, Voltage, Temperature or Range monitor
starts with; monitors that already exist keep their text.
Placeholders: `%group%`, `%count%`, `%items%` and `%count:mismatch|mismatches%`.

With the English defaults and the three devices *Porta da Sala*, *Janela do Quarto*, *Porta da Cozinha*:

| Open | `mismatch_count` | `match_count` | `mismatch_list` | `message` |
|---|---|---|---|---|
| none | `0` | `3` | empty | `All doors and windows are closed.` |
| Porta da Sala | `1` | `2` | `Porta da Sala` | `Porta da Sala is open.` |
| Porta da Sala, Janela do Quarto | `2` | `1` | `Porta da Sala` and `Janela do Quarto` on separate lines | `2 doors/windows open: Porta da Sala and Janela do Quarto.` |

`mismatch_list` is one name per line (handy for a loop or a notification), while `%items%` inside a message
is a readable list joined by the group's conjunction (`and`, or `e` in Portuguese). Your own wording in
Portuguese, written once in the group's form:

```
0:    Todas as portas e janelas estão fechadas.
1:    %items% está aberta.
many: Há %count% itens abertos: %items%.
→ Há 2 itens abertos: Porta da Sala e Janela do Quarto.
```

**Check state group** returns `group_name`, `checked_count`, `match_count`, `mismatch_count`,
`mismatch_list` and `message`; **Get group statistics** returns `mismatch_seconds`,
`mismatch_duration_human` and `check_count` (an estimate from the 5-minute poll, not an exact stopwatch).

## 7. Availability

Nothing to set up for the scan; add a watchdog to a device you want its own limit and Flow for.

| Card | Tokens |
|---|---|
| **A device needs attention** (scan; fires once per new problem, the first scan is silent) | `device`, `zone`, `last_seen`, `reason` (`unavailable`, `stale` or `low_battery`), `battery` (`0` when not a battery problem), `message` (a sentence in the Default message language, for example `Sensor parou de reportar` or `Sensor está com a bateria baixa (9%)`) |
| **Device became unavailable** (watchdog) | `device`, `zone`, `last_seen`, `reason`, `message` (`Sensor não reporta há mais de 12 h` or `Sensor ficou indisponível`) |
| **Device became available** (watchdog) | `device`, `downtime` (for example `5 h 29 min`), `message` (`Sensor voltou a ficar disponível depois de 5 h 29 min`) |
| **Watched device battery is low** | `device`, `zone`, `battery`, `message` (`A bateria de Sensor está baixa (9%)`) |

The `message` of these cards, the timeline entries and the *Threshold calibrated* message are in the *Default message language* (Settings → Monitors → Message format), so a text-to-speech or a notification can use them as they are. The examples above are with *Português*.

## 8. Placeholders inside message templates

| Monitor | Placeholders |
|---|---|
| Activity | `%device%` `%monitor%` `%power%` `%time%` `%duration%` `%duration_human%` `%energy%` `%energy_today%` `%average_power%` `%max_power%` `%average_current%` `%max_current%` `%count%` `%count:word\|words%` |
| State | the same set, plus `%label%` (the state just entered) |
| Voltage | `%device%` `%monitor%` `%voltage%` `%event_type%` `%time%` `%duration%` `%duration_human%` `%min_voltage%` `%max_voltage%` `%average_voltage%` `%power%` `%energy%` |
| Temperature | `%device%` `%monitor%` `%temperature%` `%limit%` `%time%` `%duration%` `%duration_human%` `%min_temperature%` `%max_temperature%` `%battery%` `%last_reading%` |
| Range | `%device%` `%monitor%` `%value%` `%unit%` `%limit%` `%time%` `%duration%` `%duration_human%` `%min_value%` `%max_value%` `%battery%` `%last_reading%` |
| Group | `%group%` `%count%` `%items%` `%count:word\|words%` |

A placeholder that does not apply to that message renders as nothing. One switch in Settings (message
format) turns `1.5 kWh` into `1,5 kWh` in messages.

## 9. If something looks wrong

- **A number token is `0`** — there is no data for it yet (a period with no cycles, a device without current).
- **A number has many decimals in a Flow** — rounding happens as the token leaves the app; a Flow saved before
  that was added still shows the old text in entries already written.
- **The Timeline shows `...T14:02:00.000Z`** — you used `timestamp`; use `time`.
- **Tokens do not appear on an action card** — Standard Flow does not show action-card tokens; use Advanced
  Flow, or react to the monitor's own trigger card.
- **A Flow for a deleted monitor errors with "not found"** — the card reports it on purpose, so a broken Flow
  is visible; pick the monitor again.
- **Settings shows a monitor as "Calibrating"** — it is using a default threshold until the device's own
  history shows a clear standby/active split; hover the badge to see how far it got. A split that was found
  is applied at the next check, which can take up to 30 minutes.
