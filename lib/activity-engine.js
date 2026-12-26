'use strict';

const { HISTORY_RETENTION_MS } = require('./time');

const ACTIVE = 'ACTIVE';
const STANDBY = 'STANDBY';

// A gap this long between samples usually means Homey or the device was offline/rebooted,
// not that the previous state genuinely held for the whole span. Past this threshold the
// interval is discarded instead of being counted as hours of phantom activity/standby time.
const MAX_GAP_SECONDS = 4 * 60 * 60;

// Same bucketing idea as VoltageEngine's own VOLTAGE_BUCKET_MS (see lib/voltage-engine.js) and
// the same reason: a fast-sampling device (measure_power reporting every few seconds while
// running) otherwise pushes one period per raw sample, which is exactly the shape that caused
// a live "Memory Warning Limit Reached" crash for voltage monitors before bucketing was added
// there — confirmed live for an activity monitor too via export_data (dozens of few-second-long
// ACTIVE periods for one continuous pump run). Coalescing same-state samples within this window
// into one period, tracking min/max power instead of a single value, cuts period volume with no
// loss to _suggestedThreshold's gap search (still sees each bucket's extremes) or to
// active_duration/energy totals (summed/prorated from startedAt/endedAt either way).
const ACTIVITY_BUCKET_MS = 60 * 1000;

// Three monitor flavors share this one engine: a 'power' monitor (default) crosses a numeric
// threshold, a 'state' monitor just mirrors a boolean capability (a door, a presence sensor)
// directly, and a 'manual' monitor never decides on its own at all — its state only ever
// changes via startNow/stopNow, driven by whatever Flow logic the caller trusts (e.g. a
// native "Power becomes greater than X" trigger). Returning the monitor's own current state
// unchanged means processSample's ACTIVE/STANDBY comparison never sees a crossing to act on,
// while power/current/energy sampling into periods continues exactly as normal. Everything
// past this point (cycles, periods, grace windows, retention, median stats) is identical
// across all three; only the raw ACTIVE/STANDBY decision differs.
function stateFor(monitor, power) {
  if (monitor.mode === 'state') return power ? ACTIVE : STANDBY;
  if (monitor.mode === 'manual') return monitor.state;
  // Not calibrated yet (see parseThreshold in store/activity-monitors.js) — stay STANDBY so nothing
  // false-triggers off `Number(null) === 0` while raw power samples accumulate for
  // app.js's auto-calibration to find a real threshold from.
  if (monitor.threshold == null) return STANDBY;
  return Number(power) > Number(monitor.threshold) ? ACTIVE : STANDBY;
}

// A state monitor's session can be a few seconds (a door opened and shut) — rounding
// straight to minutes would show "0 min" for every one of those, indistinguishable from
// each other. Below a minute, show seconds instead; a power/energy cycle (typically minutes
// or hours) is unaffected since it's essentially never under a minute.
function humanDuration(seconds) {
  const safeSeconds = Math.max(0, Math.round(seconds));
  if (safeSeconds < 60) return `${safeSeconds}s`;
  const minutes = Math.round(safeSeconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function average(values) { return values.length ? values.reduce((total, value) => total + value, 0) / values.length : null; }
function maximum(values) { return values.length ? Math.max(...values) : null; }
// Robust to outliers where average() isn't — one abnormally long cycle pulls the mean with
// it, but leaves the median untouched. Mode isn't offered alongside these: duration/energy/
// power readings are continuous, so "most frequent exact value" is normally meaningless
// without first bucketing into ranges, which this app deliberately doesn't do.
function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
// The value below which `fraction` (0..1) of the values fall, interpolating between neighbours (so P50 is the
// median). Used for the P25 / P75 of cycle duration and energy: with the median they show the spread.
function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * Math.min(1, Math.max(0, fraction));
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}
function numericValues(items, field) { return items.map((item) => item[field]).filter(Number.isFinite); }

// ACTIVE→STANDBY waits the longer of the two: "was this drop even real, or just noise"
// (minConfirmationSeconds) and "should a brief-but-real pause still count as one session"
// (continuityMinutes). Both just delay when the transition is acted on and get backdated to
// the original drop instant either way, so one combined threshold produces identical
// observable behavior to gating them one after the other.
function standbyGraceSeconds(monitor) { return Math.max((monitor.continuityMinutes || 0) * 60, monitor.minConfirmationSeconds || 0); }

// Whether a value of a State monitor's capability counts as active. activeValues unset (every plain boolean monitor): raw
// true is active. Set (an appliance's own state, "Power Off" / "Running"): matched without regard to case or spaces, so a
// slightly different casing typed at setup time doesn't silently never match.
function isActiveValue(monitor, value) {
  if (!monitor.activeValues?.length) return Boolean(value);
  return monitor.activeValues.some((v) => v.trim().toLowerCase() === String(value).trim().toLowerCase());
}

class ActivityEngine {
  // `power` alone decides ACTIVE/STANDBY (via stateFor) — for a 'state' monitor this is a
  // pre-resolved boolean, not a wattage. `wattage`, when given, is what actually gets stored
  // for stats (periods[].power, cycle averagePower/maxPower) instead — lets a state monitor
  // with a separate auxiliary power capability track real watts while still deciding
  // ACTIVE/STANDBY off its own reliable state signal, not a threshold guess. Omitted (every
  // existing caller), stats fall back to `power` itself — unchanged behavior.
  processSample(monitor, { power, wattage, energy = null, current = null, timestamp = Date.now() }) {
    const rawState = stateFor(monitor, power);
    const statsPower = wattage !== undefined ? Number(wattage) : Number(power);
    const previous = monitor.lastSample;
    const events = [];
    if (previous) {
      const elapsedSeconds = Math.max(0, (timestamp - previous.timestamp) / 1000);
      if (elapsedSeconds > MAX_GAP_SECONDS) {
        // Treat the reconnection as a clean restart of the current cycle rather than
        // attributing the unknown downtime to it.
        if (monitor.state === ACTIVE) monitor.activeSince = timestamp;
      } else {
        // An interval is represented by its opening sample. The closing sample only
        // tells us that the following interval has changed state.
        monitor.totals[monitor.state === ACTIVE ? 'activeSeconds' : 'standbySeconds'] += elapsedSeconds;
        // A negative raw delta means the meter was reset/replaced, not that consumption was
        // negative — clamped to 0 either way (unchanged behavior), but now flagged instead of
        // silently looking identical to "genuinely measured zero" for this interval.
        const rawDelta = Number.isFinite(energy) && Number.isFinite(previous.energy) ? energy - previous.energy : null;
        const meterReset = rawDelta !== null && rawDelta < 0;
        const energyDelta = rawDelta !== null ? Math.max(0, rawDelta) : null;
        if (energyDelta !== null) {
          const delta = energyDelta;
          monitor.totals[monitor.state === ACTIVE ? 'activeEnergy' : 'standbyEnergy'] += delta;
        }
        this._recordPeriod(monitor, { startedAt: previous.timestamp, endedAt: timestamp, state: monitor.state, seconds: elapsedSeconds, energy: energyDelta, power: previous.power, current: previous.current, meterReset });
      }
    }

    if (monitor.state === STANDBY && rawState === ACTIVE) {
      const confirmSeconds = monitor.minConfirmationSeconds || 0;
      if (confirmSeconds > 0) {
        if (!monitor.pendingActiveSince) {
          // A single reading above the threshold could be noise/flapping — wait for it to
          // hold before confirming a real start. No timer needed here (unlike the standby
          // side): a device that's genuinely turning on will keep reporting samples within
          // this short a window; one that doesn't was noise anyway.
          monitor.pendingActiveSince = timestamp;
        } else if ((timestamp - monitor.pendingActiveSince) / 1000 >= confirmSeconds) {
          this._confirmActive(monitor, monitor.pendingActiveSince, statsPower, events);
        }
      } else {
        this._confirmActive(monitor, timestamp, statsPower, events);
      }
    } else if (monitor.state === STANDBY && rawState === STANDBY && monitor.pendingActiveSince) {
      monitor.pendingActiveSince = null; // dropped back before confirming — was noise
    } else if (monitor.state === ACTIVE && rawState === STANDBY) {
      const graceSeconds = standbyGraceSeconds(monitor);
      if (graceSeconds > 0) {
        if (!monitor.pendingStandbySince) {
          // Also covers a variable-load device's brief pause between phases (washer/dryer) —
          // hold the transition open instead of closing the cycle immediately, and let app.js
          // schedule a real timer for it: if no further sample ever arrives (power drops and
          // just stays there), nothing would otherwise wake this engine up to resolve it.
          monitor.pendingStandbySince = timestamp;
          events.push({ type: 'continuity_pending', timestamp });
        } else if ((timestamp - monitor.pendingStandbySince) / 1000 >= graceSeconds) {
          this._finalizeStandby(monitor, monitor.pendingStandbySince, statsPower, events);
        }
        // else: still within the grace window — stay ACTIVE, no event yet.
      } else {
        this._finalizeStandby(monitor, timestamp, statsPower, events);
      }
    } else if (monitor.state === ACTIVE && rawState === ACTIVE && monitor.pendingStandbySince) {
      // Power recovered before the grace window expired — the session was never interrupted.
      monitor.pendingStandbySince = null;
    }

    monitor.lastSample = { power: statsPower, energy: Number.isFinite(energy) ? Number(energy) : null, current: Number.isFinite(current) ? Number(current) : null, timestamp };
    return events;
  }

  // Called from a timer scheduled when a continuity/confirmation grace window opens (see
  // 'continuity_pending' above), in case no further capability update ever arrives to let
  // processSample notice the window has expired on its own.
  finalizePendingStandby(monitor, now) {
    if (!monitor.pendingStandbySince) return [];
    if ((now - monitor.pendingStandbySince) / 1000 < standbyGraceSeconds(monitor)) return [];
    const events = [];
    this._finalizeStandby(monitor, monitor.pendingStandbySince, monitor.lastSample?.power, events);
    return events;
  }

  // Manual override for devices with no meaningful power/standby signal at all (a pure
  // on/off pump or switch) — driven by whatever Flow logic the user already has (e.g. a
  // native "Power becomes greater than X" trigger, or an on/off capability change), instead
  // of this engine's own threshold crossing. Bypasses continuity/confirmation grace windows
  // entirely: those exist to filter noise out of a raw numeric sample, but a manual command is
  // never noisy — it's an explicit "this session started/ended now". No-ops if the monitor is
  // already in the requested state, so wiring the same trigger twice can't double-count a cycle.
  startNow(monitor, timestamp = Date.now()) {
    const events = [];
    if (monitor.state === ACTIVE) return events;
    monitor.pendingActiveSince = null;
    this._closePreTransitionGap(monitor, timestamp);
    this._confirmActive(monitor, timestamp, monitor.lastSample?.power ?? null, events);
    return events;
  }
  stopNow(monitor, timestamp = Date.now()) {
    const events = [];
    if (monitor.state !== ACTIVE) return events;
    monitor.pendingStandbySince = null;
    this._closePreTransitionGap(monitor, timestamp);
    this._finalizeStandby(monitor, timestamp, monitor.lastSample?.power ?? null, events);
    return events;
  }
  // startNow/stopNow force a state change outside processSample's normal sample-by-sample
  // flow. Without this, the *next* real processSample call would compute its elapsed-time
  // period against monitor.lastSample.timestamp — which can be from well before this manual
  // transition — and tag that entire stale gap with the state AFTER the transition (confirmed
  // live: a manual start_activity left monitor.lastSample untouched, so the following power
  // reading created one ~1000s period covering mostly-standby time but flagged ACTIVE, since
  // monitor.state had already flipped). Closing the gap here first attributes it to whichever
  // state was actually true throughout it — no energy reading exists exactly at `timestamp`,
  // so the synthetic period carries none rather than fabricating one.
  _closePreTransitionGap(monitor, timestamp) {
    const previous = monitor.lastSample;
    if (!previous) return;
    const elapsedSeconds = Math.max(0, (timestamp - previous.timestamp) / 1000);
    if (elapsedSeconds > 0 && elapsedSeconds <= MAX_GAP_SECONDS) {
      monitor.totals[monitor.state === ACTIVE ? 'activeSeconds' : 'standbySeconds'] += elapsedSeconds;
      this._recordPeriod(monitor, { startedAt: previous.timestamp, endedAt: timestamp, state: monitor.state, seconds: elapsedSeconds, energy: null, power: previous.power, current: previous.current, meterReset: false });
    }
    monitor.lastSample = { ...previous, timestamp };
  }
  // Coalesces into the previous period instead of pushing a new one when it's still within the
  // same bucket window AND the same state — never spanning a state transition matters just like
  // for voltage: _suggestedThreshold reads minPower/maxPower per period to find the standby/
  // active split, and a bucket straddling both would blur exactly the boundary it's looking
  // for. `state` here is always the caller's own `monitor.state` read before anything in this
  // same processSample call could have mutated it (the push happens earlier in the call than
  // any transition handling) — never a value already flipped by the very transition that just
  // started this interval, avoiding the same bug class VoltageEngine's own bucketing fix
  // originally caught. Energy sums across the bucket (accumulating null only stays null when
  // every sample in it had none — a monitor either always reports energy or never does, never
  // intermittently). power/current keep both their true min/max (a brief dip or spike inside a
  // long run still shows up for calibration) AND a sum+count for a true sample-weighted average
  // later — _finalizeStandby computes a cycle's averagePower/averageCurrent from these, same
  // idea as voltageStatistics' own sample-weighted average_voltage. power is essentially always
  // finite (the engine's own state machine requires a numeric or boolean reading to run at
  // all), so its sample count always advances; current is genuinely optional (only present with
  // an auxiliary current capability), so it gets its own count that only advances when present —
  // otherwise a bucket with a couple of current-less samples would silently under-average.
  _recordPeriod(monitor, { startedAt, endedAt, state, seconds, energy, power, current, meterReset }) {
    monitor.periods ||= [];
    const lastPeriod = monitor.periods[monitor.periods.length - 1];
    if (lastPeriod && lastPeriod.state === state && (endedAt - lastPeriod.startedAt) < ACTIVITY_BUCKET_MS) {
      lastPeriod.endedAt = endedAt;
      lastPeriod.seconds += seconds;
      lastPeriod.energy = (lastPeriod.energy === null && energy === null) ? null : (lastPeriod.energy || 0) + (energy || 0);
      if (Number.isFinite(power)) {
        lastPeriod.minPower = Number.isFinite(lastPeriod.minPower) ? Math.min(lastPeriod.minPower, power) : power;
        lastPeriod.maxPower = Number.isFinite(lastPeriod.maxPower) ? Math.max(lastPeriod.maxPower, power) : power;
        lastPeriod.powerSum += power;
        lastPeriod.sampleCount += 1;
      }
      if (Number.isFinite(current)) {
        lastPeriod.maxCurrent = Number.isFinite(lastPeriod.maxCurrent) ? Math.max(lastPeriod.maxCurrent, current) : current;
        lastPeriod.currentSum += current;
        lastPeriod.currentSampleCount += 1;
      }
      lastPeriod.current = current;
      lastPeriod.meterReset = lastPeriod.meterReset || meterReset;
    } else {
      monitor.periods.push({
        startedAt, endedAt, state, seconds, energy,
        minPower: power, maxPower: power, powerSum: Number.isFinite(power) ? power : 0, sampleCount: Number.isFinite(power) ? 1 : 0,
        maxCurrent: current, currentSum: Number.isFinite(current) ? current : 0, currentSampleCount: Number.isFinite(current) ? 1 : 0,
        current, meterReset
      });
    }
    // periods are always appended in chronological order, so the oldest is always index 0 —
    // checking just that one avoids re-filtering (allocating a whole new array from) the entire
    // list on every single sample, which is nearly always a no-op this early in the app's life
    // anyway. Confirmed live: with 13k+ periods on a fast-sampling capability, doing a full
    // filter() per sample was a real, growing CPU cost behind a recurring "CPU Warning Limit
    // Reached" crash.
    const retention = endedAt - HISTORY_RETENTION_MS;
    if (monitor.periods[0].endedAt < retention) monitor.periods = monitor.periods.filter((period) => period.endedAt >= retention);
  }

  _confirmActive(monitor, startTimestamp, power, events) {
    monitor.pendingActiveSince = null;
    monitor.totals.cycleCount += 1;
    monitor.activeSince = startTimestamp;
    monitor.state = ACTIVE;
    events.push({ type: 'started', power, timestamp: startTimestamp });
  }

  _finalizeStandby(monitor, endTimestamp, power, events) {
    if (!monitor.activeSince) return;
    const duration = Math.max(0, (endTimestamp - monitor.activeSince) / 1000);
    const cyclePeriods = (monitor.periods || []).filter((period) => period.startedAt >= monitor.activeSince && period.startedAt < endTimestamp && period.state === ACTIVE);
    // powerSum/sampleCount (and the current equivalents) per period — see _recordPeriod — give
    // a true sample-weighted average across a cycle's periods regardless of how many raw
    // samples got bucketed into each one; falls back to treating a legacy single-`power`-per-
    // period entry as its own one-sample bucket.
    const totalPowerSamples = cyclePeriods.reduce((sum, p) => sum + (p.sampleCount ?? (Number.isFinite(p.power) ? 1 : 0)), 0);
    const totalPowerSum = cyclePeriods.reduce((sum, p) => sum + (p.powerSum ?? (Number.isFinite(p.power) ? p.power : 0)), 0);
    const averagePower = totalPowerSamples ? totalPowerSum / totalPowerSamples : null;
    const maxPower = maximum(cyclePeriods.map((p) => p.maxPower ?? p.power).filter(Number.isFinite));
    const totalCurrentSamples = cyclePeriods.reduce((sum, p) => sum + (p.currentSampleCount ?? (Number.isFinite(p.current) ? 1 : 0)), 0);
    const totalCurrentSum = cyclePeriods.reduce((sum, p) => sum + (p.currentSum ?? (Number.isFinite(p.current) ? p.current : 0)), 0);
    const averageCurrent = totalCurrentSamples ? totalCurrentSum / totalCurrentSamples : null;
    const maxCurrent = maximum(cyclePeriods.map((p) => p.maxCurrent ?? p.current).filter(Number.isFinite));
    const cycleEnergy = numericValues(cyclePeriods, 'energy').reduce((total, value) => total + value, 0);
    monitor.cycles.push({ startedAt: monitor.activeSince, endedAt: endTimestamp, duration, averagePower, maxPower, averageCurrent, maxCurrent, energy: cycleEnergy });
    monitor.lastCycleEndedAt = endTimestamp; // outlives cycles[], which is pruned after a year
    events.push({ type: 'finished', power, timestamp: endTimestamp, duration, duration_human: humanDuration(duration), energy: cycleEnergy, average_power: averagePower, max_power: maxPower, average_current: averageCurrent, max_current: maxCurrent });
    monitor.activeSince = null;
    monitor.pendingStandbySince = null;
    monitor.state = STANDBY;
  }
}

module.exports = { ACTIVE, STANDBY, ActivityEngine, stateFor, isActiveValue, humanDuration, average, maximum, median, percentile, standbyGraceSeconds };
