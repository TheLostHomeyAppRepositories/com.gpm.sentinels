'use strict';

// Pure statistics computation, extracted out of app.js — takes plain monitor/counter objects,
// an explicit period/timeZone/now, and (for generateTextReport only) the store's raw
// collections, instead of reaching into `this` for any of it. Matches the convention already
// used by lib/activity-engine.js and lib/voltage-engine.js: operate on a passed-in object, no
// Homey dependency, no logging — app.js keeps thin same-named delegating methods
// (`_statistics`, `_stateStatistics`, etc.) so every existing internal call site and api.js's
// contract with app.js are unaffected by this move.
const { ACTIVE, average, maximum, median, percentile, humanDuration } = require('./activity-engine');
const { UNDERVOLTAGE, OVERVOLTAGE } = require('./voltage-engine');
const { NORMAL, TEMPERATURE_NAMES } = require('./temperature-engine');
const { RANGE_NAMES } = require('./range-engine');
const { startOfLocalDay, recentLocalDayStarts, localDateKey, firstLocalDayKeyFrom } = require('./time');
const { renderMessage, formatFixed, formatReading } = require('./message-template');
const { wordingFor } = require('./wording');

// A handful of cycles isn't enough for a median to mean anything (one long cycle would swing it
// wildly) — below this, median_duration/median_energy come back null ("still learning") rather
// than a misleadingly precise-looking number.
const MEDIAN_MIN_CYCLES = 5;
// The weekly trend compares this week with the one before; a previous week with only one or two cycles is not
// a baseline (1 cycle against 3 reads as +200 %). Below this many cycles it says "not enough data" instead.
const TREND_MIN_BASELINE_CYCLES = 3;
// Below this many raw power samples, a "gap" in the data is as likely to be sampling noise as a
// real standby/active split — _suggestedThreshold returns null (not yet confident) rather than
// guessing early.
const THRESHOLD_SUGGESTION_MIN_SAMPLES = 30;
// The suggested gap's high side must be at least this many times the low side to be treated as
// a genuine standby/active split, not two points that happen to differ within one noisy cluster.
const THRESHOLD_SUGGESTION_MIN_GAP_RATIO = 4;

// Small, local, pure formatting helpers — duplicated from app.js's own `num`/`formatEnergy`
// rather than imported back from it (this file has no dependency on app.js, and each is one
// line). generateTextReport is the only function here that needs to coerce nulls and format
// units for a human sentence; every other function in this file keeps returning raw
// possibly-null values, same as before this file existed — app.js's Flow-token boundary is
// still where `num()` gets applied to those.
const num = (value) => (Number.isFinite(value) ? value : 0);
const formatEnergy = (kwh) => (kwh < 1 ? `${Math.round(kwh * 1000)} Wh` : `${formatFixed(kwh, 2)} kWh`);

function periodStatistics(monitor, start, end, timeZone = 'UTC') {
  const periods = (monitor.periods || []).filter((item) => item.endedAt > start && item.startedAt < end);
  const active = periods.filter((item) => item.state === ACTIVE);
  const standby = periods.filter((item) => item.state !== ACTIVE);
  const overlapSeconds = (item) => Math.max(0, Math.min(item.endedAt, end) - Math.max(item.startedAt, start)) / 1000;
  const sum = (items, field) => items.reduce((total, item) => total + (field === 'seconds' ? overlapSeconds(item) : (item[field] || 0)), 0);
  // Filtered by when the cycle ENDED, not started — a session that started before local
  // midnight and finished today (an AC left running overnight) must count as today's cycle.
  // Filtering by startedAt instead silently dropped it from every period's cycle_count/
  // average_power/max_power forever (it never started "today", so "today" always excluded
  // it, and by the time "yesterday" is queried the window has already moved on) — confirmed
  // live: a unit active since before midnight showed 0 cycles / no average power for the
  // entire day even after it turned off. periods[] doesn't have this problem since it's
  // filtered by overlap and prorated across the midnight split (see splitPeriodByLocalDay).
  const cycles = (monitor.cycles || []).filter((cycle) => cycle.endedAt > start && cycle.endedAt <= end);
  // Sourced from cycles (never pruned/condensed), not periods (condensed after ~7 days) —
  // keeps power/current stats accurate for "month"/"all" queries regardless of how much of
  // the raw period detail behind them has already been folded into daily summaries.
  const numeric = (items, field) => items.map((item) => item[field]).filter(Number.isFinite);
  const powers = numeric(cycles, 'averagePower');
  const currents = numeric(cycles, 'averageCurrent');
  const peakPowers = numeric(cycles, 'maxPower');
  const peakCurrents = numeric(cycles, 'maxCurrent');
  const hasEnoughCycles = cycles.length >= MEDIAN_MIN_CYCLES;
  const medianDuration = hasEnoughCycles ? median(numeric(cycles, 'duration')) : null;
  const medianEnergy = hasEnoughCycles ? median(numeric(cycles, 'energy')) : null;
  // The quartiles show the spread around that median (same minimum of cycles).
  const quartile = (field, fraction) => (hasEnoughCycles ? percentile(numeric(cycles, field), fraction) : null);
  const p25Duration = quartile('duration', 0.25);
  const p75Duration = quartile('duration', 0.75);
  // Daily summaries (see SentinelStore#consolidateHistory) fill in duration/energy for
  // anything older than the granular period retention window.
  // Their dates are local calendar days, so the window is compared as local days too.
  const firstDay = firstLocalDayKeyFrom(start, timeZone);
  const endDay = firstLocalDayKeyFrom(end, timeZone);
  const daily = (monitor.dailySummaries || []).reduce((acc, day) => {
    if (day.date >= firstDay && day.date < endDay) {
      acc.activeSeconds += day.activeSeconds; acc.standbySeconds += day.standbySeconds;
      acc.activeEnergy += day.activeEnergy; acc.standbyEnergy += day.standbyEnergy;
      acc.meterResetCount += day.meterResetCount || 0;
    }
    return acc;
  }, { activeSeconds: 0, standbySeconds: 0, activeEnergy: 0, standbyEnergy: 0, meterResetCount: 0 });
  // A negative energy delta (meter replaced/reset) is already clamped to 0 above like
  // before — this only tells the difference between "genuinely measured zero" and "a
  // reset happened here," instead of the two silently looking identical. Sparse field:
  // absent when nothing was detected in the requested period, same convention as
  // getWidgetSummary's null-for-no-data fields.
  const hadMeterReset = periods.some((item) => item.meterReset) || daily.meterResetCount > 0;
  // "All" reaches past the 90 days of daily summaries through the lifetime totals the engine keeps.
  const lifetime = start <= 0 ? monitor.totals || {} : {};
  const activeSeconds = Math.max(sum(active, 'seconds') + daily.activeSeconds, lifetime.activeSeconds || 0);
  const standbySeconds = Math.max(sum(standby, 'seconds') + daily.standbySeconds, lifetime.standbySeconds || 0);
  const activeEnergy = Math.max(sum(active, 'energy') + daily.activeEnergy, lifetime.activeEnergy || 0);
  const standbyEnergy = Math.max(sum(standby, 'energy') + daily.standbyEnergy, lifetime.standbyEnergy || 0);
  return {
    // start <= 0 is the "all" period: old cycles are pruned (see store.js CYCLE_RETENTION_DAYS), so
    // the lifetime counter is the accurate number there, not what's left in cycles[].
    cycle_count: start <= 0 ? Math.max(cycles.length, monitor.totals?.cycleCount || 0) : cycles.length, active_duration: activeSeconds, standby_duration: standbySeconds,
    total_energy: activeEnergy + standbyEnergy, active_energy: activeEnergy, standby_energy: standbyEnergy,
    average_power: average(powers), max_power: maximum(peakPowers), average_current: average(currents), max_current: maximum(peakCurrents),
    median_duration: medianDuration, median_duration_human: medianDuration !== null ? humanDuration(medianDuration) : null, median_energy: medianEnergy,
    p25_duration: p25Duration, p25_duration_human: p25Duration !== null ? humanDuration(p25Duration) : null,
    p75_duration: p75Duration, p75_duration_human: p75Duration !== null ? humanDuration(p75Duration) : null,
    p25_energy: quartile('energy', 0.25), p75_energy: quartile('energy', 0.75),
    energy_quality: hadMeterReset ? 'meter_reset' : null
  };
}

// The one-line "this week against the last" in a language (`messages` is wordingFor(language).notificationMessages).
function trendSummary(trend, messages) {
  const label = (item) => (!item.hasBaseline
    ? (trend.previousCycles > 0 && !trend.enoughData ? messages.trendNotEnough : messages.trendNoBaseline)
    : `${item.percent >= 0 ? '+' : ''}${formatFixed(item.percent, 1)}%`);
  return renderMessage(messages.trendFrame, { activity: label(trend.activeDuration), cycles: label(trend.cycleCount), energy: label(trend.energy) });
}

function weeklyTrend(monitor, now, timeZone = 'UTC') {
  const week = 7 * 24 * 60 * 60 * 1000;
  const current = periodStatistics(monitor, now - week, now, timeZone);
  const previous = periodStatistics(monitor, now - 2 * week, now - week, timeZone);
  const enoughData = previous.cycle_count >= TREND_MIN_BASELINE_CYCLES;
  const compare = (key) => {
    const value = current[key]; const baseline = previous[key];
    const hasBaseline = enoughData && baseline !== 0;
    const percent = hasBaseline ? ((value - baseline) / baseline) * 100 : 0;
    return { current: value, previous: baseline, percent, hasBaseline };
  };
  const activeDuration = compare('active_duration'); const cycleCount = compare('cycle_count'); const energy = compare('total_energy');
  const trend = { activeDuration, cycleCount, energy, enoughData, previousCycles: previous.cycle_count };
  return { ...trend, summary: trendSummary(trend, wordingFor('en').notificationMessages) };
}

// The numbers of one period ('day' is since local midnight, 'week' and 'month' are rolling, anything else is everything),
// without the week-on-week trend: the cheaper one for callers that only need the totals.
function periodTotals(monitor, period, timeZone, now = Date.now()) {
  // "day" means since local midnight, what people mean by "today" for energy; a rolling 24 h window would
  // answer a different question.
  const rollingWindowDays = { week: 7, month: 30 };
  const start = period === 'day'
    ? startOfLocalDay(new Date(now), timeZone).getTime()
    : rollingWindowDays[period] ? now - rollingWindowDays[period] * 24 * 60 * 60 * 1000 : 0;
  return periodStatistics(monitor, start, now, timeZone);
}

// The numbers of one period. The week-on-week trend is not in here: it reads two more weeks of history, and only
// the two "Get ... statistics" cards want it (see _trendTokensFor in lib/app/summaries.js).
// The usual (median) cycle duration over the whole history, the same number statistics(monitor, 'all') gives as
// median_duration, without totalling periods and daily summaries: the cycle triggers need only this, on every cycle.
function medianCycleDuration(monitor) {
  const cycles = monitor.cycles || [];
  return cycles.length >= MEDIAN_MIN_CYCLES ? median(cycles.map((cycle) => cycle.duration).filter(Number.isFinite)) : null;
}

function statistics(monitor, period = 'all', timeZone, now = Date.now()) {
  return periodTotals(monitor, period, timeZone, now);
}

// Same underlying period/cycle math as statistics() — a state monitor is just an activity
// monitor with no power/energy signal by default — but only the fields that mean something
// for a boolean capability are surfaced, so a door's stats card doesn't show "Peak power: 0
// W". When an auxiliary power capability IS being tracked (see app.js's _sampleState),
// periods/cycles already carry real wattage/energy — statistics() computes
// average_power/total_energy from them with no changes needed there, this just decides
// whether to surface them.
const POWER_CAPABILITIES = ['measure_power', 'meter_power', 'measure_current'];

function stateStatistics(monitor, period = 'all', timeZone, now = Date.now()) {
  const stats = statistics(monitor, period, timeZone, now);
  // Power, energy or current: a voltage reading alone gives nothing to report here.
  const tracksPower = (monitor.auxiliaryCapabilities || []).some((capability) => POWER_CAPABILITIES.includes(capability));
  return {
    cycle_count: stats.cycle_count, true_duration: stats.active_duration, false_duration: stats.standby_duration,
    true_label: monitor.trueLabel, false_label: monitor.falseLabel,
    median_duration: stats.median_duration, median_duration_human: stats.median_duration_human,
    p25_duration: stats.p25_duration, p25_duration_human: stats.p25_duration_human, p75_duration: stats.p75_duration, p75_duration_human: stats.p75_duration_human,
    ...(tracksPower ? {
      energy: stats.total_energy, average_power: stats.average_power, max_power: stats.max_power,
      average_current: stats.average_current, max_current: stats.max_current
    } : {})
  };
}

function voltageStatistics(monitor, period = 'all', timeZone, now = Date.now()) {
  const rollingWindowDays = { week: 7, month: 30 };
  const start = period === 'day'
    ? startOfLocalDay(new Date(now), timeZone).getTime()
    : rollingWindowDays[period] ? now - rollingWindowDays[period] * 24 * 60 * 60 * 1000 : 0;
  const periods = (monitor.periods || []).filter((item) => item.endedAt > start && item.startedAt < now);
  // minVoltage/maxVoltage/voltageSum/sampleCount per period (see VoltageEngine#processSample's
  // bucketing) — falls back to the older single-`voltage`-per-period shape for anything still
  // stored that way. average_voltage is sum-of-samples/count-of-samples rather than an
  // average-of-bucket-averages, so a long bucket doesn't get diluted to the same weight as a
  // short one.
  const periodMins = periods.map((item) => item.minVoltage ?? item.voltage).filter(Number.isFinite);
  const periodMaxes = periods.map((item) => item.maxVoltage ?? item.voltage).filter(Number.isFinite);
  const totalSampleCount = periods.reduce((sum, item) => sum + (item.sampleCount ?? (Number.isFinite(item.voltage) ? 1 : 0)), 0);
  const totalVoltageSum = periods.reduce((sum, item) => sum + (item.voltageSum ?? (Number.isFinite(item.voltage) ? item.voltage : 0)), 0);
  // Daily summaries (see SentinelStore#consolidateHistory) fill in min/max for anything
  // older than the granular period retention window. They don't track an average (only
  // min/max are kept once consolidated, to avoid carrying a running sum+count forever), so
  // average_voltage naturally only reflects the still-granular window.
  const firstDay = firstLocalDayKeyFrom(start, timeZone);
  const endDay = firstLocalDayKeyFrom(now, timeZone);
  const daily = (monitor.dailySummaries || []).filter((day) => day.date >= firstDay && day.date < endDay);
  const mins = periodMins.concat(daily.map((day) => day.minVoltage)).filter(Number.isFinite);
  const maxes = periodMaxes.concat(daily.map((day) => day.maxVoltage)).filter(Number.isFinite);
  const events = (monitor.events || []).filter((event) => event.startedAt >= start && event.startedAt < now);
  const undervoltageEvents = events.filter((event) => event.type === UNDERVOLTAGE);
  const overvoltageEvents = events.filter((event) => event.type === OVERVOLTAGE);
  const sumDuration = (items) => items.reduce((total, item) => total + item.duration, 0);
  return {
    average_voltage: totalSampleCount ? totalVoltageSum / totalSampleCount : null, min_voltage: mins.length ? Math.min(...mins) : null, max_voltage: maxes.length ? Math.max(...maxes) : null,
    undervoltage_count: undervoltageEvents.length, undervoltage_duration: sumDuration(undervoltageEvents),
    overvoltage_count: overvoltageEvents.length, overvoltage_duration: sumDuration(overvoltageEvents)
  };
}

// One energy total per calendar day for the last `days` days (oldest first), for the
// widget's sparkline. Reuses periodStatistics per day rather than a separate aggregation
// path, so it stays consistent with whatever the stat cards show for the same range.
// One entry per local calendar day, oldest first: { date, [field]: that day's `stat` }.
function perDay(monitor, days, timeZone, now, field, stat) {
  return recentLocalDayStarts(new Date(now), days, timeZone).map((dayStart) => {
    const dayEnd = startOfLocalDay(new Date(dayStart + 25 * 60 * 60 * 1000), timeZone).getTime();
    return { date: localDateKey(new Date(dayStart), timeZone), [field]: periodStatistics(monitor, dayStart, Math.min(dayEnd, now), timeZone)[stat] };
  });
}
// Energy per day for an activity monitor; active seconds per day (trueDuration) for a state monitor.
const dailyBreakdown = (monitor, days, timeZone, now = Date.now()) => perDay(monitor, days, timeZone, now, 'energy', 'total_energy');
const stateDailyBreakdown = (monitor, days, timeZone, now = Date.now()) => perDay(monitor, days, timeZone, now, 'trueDuration', 'active_duration');

// Hours since a monitor last finished running (or since it was first observed, when it has not finished a cycle yet);
// null while it is running now or has recorded nothing, so "has not run for N hours" is never true on no evidence.
function hoursSinceLastRun(monitor, now = Date.now()) {
  if (monitor.state === ACTIVE) return null;
  const lastCycle = (monitor.cycles || []).at(-1);
  // lastCycleEndedAt and observedSince outlive the raw periods (a week) and cycles[] (a year), which used to cap the answer at 7 days.
  const since = monitor.lastCycleEndedAt ?? lastCycle?.endedAt ?? monitor.observedSince ?? monitor.periods?.[0]?.startedAt;
  return Number.isFinite(since) ? Math.max(0, (now - since) / 3600000) : null;
}

// Who uses the most while idle: each monitor's standby energy over the period, biggest first, with its share of the
// total. Monitors with no standby energy (no kWh reading on the device) are left out. `items` is
// [{ id, name, kind, monitor }].
function standbyRanking(items, period, timeZone, now = Date.now()) {
  const rows = items
    .map(({ id, name, kind, monitor }) => ({ id, name, kind, standbyEnergy: periodTotals(monitor, period, timeZone, now).standby_energy || 0 }))
    .filter((row) => row.standbyEnergy > 0)
    .sort((a, b) => b.standbyEnergy - a.standbyEnergy);
  const total = rows.reduce((sum, row) => sum + row.standbyEnergy, 0);
  return { period, totalStandbyEnergy: total, rows: rows.map((row) => ({ ...row, sharePercent: Math.round((row.standbyEnergy / total) * 100) })) };
}

// Finds a threshold by locating the widest gap in the monitor's raw power sample history —
// works well for appliances with a clearly separated standby draw (clock/display
// electronics, a few watts) and active draw (heating element/motor, much higher), which is
// the common shape a device like this actually has. `minClusterSize` samples are required
// on both sides of the split so a single outlier reading can't be mistaken for "the gap".
// Reports the observed low/high bounds alongside the suggestion so the user can judge how
// convincing the gap really is, instead of trusting a bare number.
// Looks for the standby/active split in a monitor's recent power history and explains itself:
// { suggestion } on success, otherwise { reason, details } saying which check stopped it and what the
// data looked like, so "why is this monitor still calibrating?" can be answered from the log
// instead of guessed. suggestedThreshold() below is the plain answer most callers want.
function analyzeThreshold(monitor) {
  const periods = monitor.periods || [];
  // Cheap length check before the sort below — called on every sample while a monitor is still
  // calibrating (see app.js's _maybeAutoCalibrate). Each period contributes up to 2 values below
  // (min+max), so this only needs half as many periods as the real threshold to be worth sorting for.
  if (periods.length * 2 < THRESHOLD_SUGGESTION_MIN_SAMPLES) return { reason: 'too_few_periods', details: { periods: periods.length } };
  // minPower/maxPower per period (see ActivityEngine#_recordPeriod's bucketing) — falls back to the
  // older single-`power`-per-period shape for anything still stored that way. Using both extremes
  // keeps the gap search seeing genuine outliers even when several raw samples got bucketed together.
  const values = periods.flatMap((period) => [period.minPower ?? period.power, period.maxPower ?? period.power]).filter(Number.isFinite).sort((a, b) => a - b);
  if (values.length < THRESHOLD_SUGGESTION_MIN_SAMPLES) return { reason: 'too_few_values', details: { periods: periods.length, values: values.length } };
  // A flat 10% share excluded the real gap for a lopsided duty cycle (a freezer whose compressor
  // runs most of the time). A small capped minimum still guards against a single outlier looking
  // like a cluster, without scaling up for a device that is active far more often than idle.
  const minClusterSize = Math.max(3, Math.min(10, Math.floor(values.length * 0.02)));
  let bestGap = -1;
  let bestIndex = -1;
  for (let i = minClusterSize; i < values.length - minClusterSize; i += 1) {
    const gap = values[i] - values[i - 1];
    if (gap > bestGap) { bestGap = gap; bestIndex = i; }
  }
  const round = (n) => Math.round(n * 10) / 10;
  const summary = {
    periods: periods.length, values: values.length, minClusterSize, min: round(values[0]), max: round(values[values.length - 1]),
    above: (limit) => values.filter((v) => v >= limit).length
  };
  const details = { periods: summary.periods, values: summary.values, minClusterSize, min: summary.min, max: summary.max, valuesAtOrAboveThreshold: summary.above(monitor.threshold ?? 0) };
  if (bestIndex === -1 || bestGap <= 0) return { reason: 'no_gap', details };
  // The two edges of the widest gap are single readings, and a single transient (a pump's start-up
  // surge, a meter glitch) sitting between the clusters made the "low" side look like 165 W instead
  // of the ~0 W the standby cluster really is — a live pump monitor stayed "calibrating" for more than
  // a week that way. So the split is judged on the clusters themselves: the 95th percentile of the low
  // side and the 5th percentile of the high side.
  const percentile = (from, to, fraction) => values[from + Math.floor((to - from) * fraction)];
  const low = percentile(0, bestIndex - 1, 0.95);
  const high = percentile(bestIndex, values.length - 1, 0.05);
  Object.assign(details, { gapLow: round(values[bestIndex - 1]), gapHigh: round(values[bestIndex]), lowRef: round(low), highRef: round(high), gapIndex: bestIndex });
  // Reject a split that's real but not convincingly a standby/active one.
  if (high < Math.max(low, 0.1) * THRESHOLD_SUGGESTION_MIN_GAP_RATIO) return { reason: 'gap_ratio_too_small', details };
  // Geometric mean lands the suggestion proportionally between the clusters rather than at their
  // arithmetic midpoint — standby and active are often an order of magnitude apart (5 W vs 1000 W).
  const threshold = Math.sqrt(Math.max(low, 0.1) * high);
  return { suggestion: { threshold: round(threshold), low, high, sampleCount: values.length } };
}

// The standby/active split read from a plain list of power readings (what Homey Insights logged for a device)
// instead of the monitor's own periods: the same gap search, null when the readings are too few or show no clear
// split. Each reading counts as one period, so it needs at least 15 of them.
function thresholdFromReadings(values) {
  const periods = (values || []).filter(Number.isFinite).map((power) => ({ minPower: power, maxPower: power }));
  return analyzeThreshold({ periods }).suggestion || null;
}

// A friendlier shape of analyzeThreshold() for Settings: how far calibration has gotten and why it
// isn't done, instead of a bare "calibrating" spinner with no visible progress. `status` is
// 'collecting' (not enough samples yet), 'inconclusive' (enough samples, but no confident standby/
// active split), or 'ready' (a suggestion exists but is not applied yet: _maybeAutoCalibrate only looks again
// after its back-off, up to CALIBRATION_MAX_RETRY_MS, so this can show for up to half an hour). Pass the
// analysis when the caller already ran analyzeThreshold() on this monitor, so it is not computed twice.
function calibrationProgress(monitor, analysis = analyzeThreshold(monitor)) {
  const round = (n) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null);
  const periodsNeeded = Math.ceil(THRESHOLD_SUGGESTION_MIN_SAMPLES / 2);
  if (analysis.suggestion) {
    return {
      status: 'ready', periodsCollected: (monitor.periods || []).length, periodsNeeded,
      valuesCollected: analysis.suggestion.sampleCount, valuesNeeded: THRESHOLD_SUGGESTION_MIN_SAMPLES,
      standbyHigh: round(analysis.suggestion.low), activeLow: round(analysis.suggestion.high), suggestedThreshold: analysis.suggestion.threshold
    };
  }
  const details = analysis.details || {};
  const base = {
    periodsCollected: details.periods ?? (monitor.periods || []).length, periodsNeeded,
    valuesCollected: details.values ?? 0, valuesNeeded: THRESHOLD_SUGGESTION_MIN_SAMPLES, reason: analysis.reason
  };
  if (analysis.reason === 'gap_ratio_too_small' || analysis.reason === 'no_gap') {
    return { ...base, status: 'inconclusive', min: details.min ?? null, max: details.max ?? null, standbyHigh: details.lowRef ?? null, activeLow: details.highRef ?? null };
  }
  return { ...base, status: 'collecting', min: null, max: null, standbyHigh: null, activeLow: null };
}

// The numbers of a Temperature or Range monitor (`names`: see lib/limit-engine.js) over a period.
// Averages are weighted by time. The time without readings is in none of the numbers. An alert still open counts too.
function limitStatistics(monitor, names, period, timeZone, now) {
  const { value, min, max, sum: sumKey, low, high } = names;
  const days = { week: 7, month: 30 }[period];
  const start = period === 'day' ? startOfLocalDay(new Date(now), timeZone).getTime() : days ? now - days * 24 * 60 * 60 * 1000 : 0;
  const periods = (monitor.periods || []).filter((item) => item.endedAt > start && item.startedAt < now);
  const firstDay = firstLocalDayKeyFrom(start, timeZone);
  const daily = (monitor.dailySummaries || []).filter((day) => day.date >= firstDay);
  const rows = [...periods, ...daily];
  const latest = monitor.lastSample && monitor.lastSample.timestamp >= start ? [monitor.lastSample[value]] : [];
  const mins = rows.map((row) => row[min]).concat(latest);
  const maxes = rows.map((row) => row[max]).concat(latest);
  const sum = (items, key) => items.reduce((total, item) => total + item[key], 0);
  const seconds = sum(rows, 'seconds');
  const events = (monitor.events || []).concat(monitor.eventSince ? [{ type: monitor.state, startedAt: monitor.eventSince, endedAt: now }] : []).filter((event) => event.endedAt >= start);
  return {
    average: seconds ? sum(rows, sumKey) / seconds : (latest[0] ?? null), min: mins.length ? Math.min(...mins) : null, max: maxes.length ? Math.max(...maxes) : null,
    highCount: events.filter((event) => event.type === high).length, lowCount: events.filter((event) => event.type === low).length,
    outside: sum(periods.filter((item) => item.state !== NORMAL), 'seconds') + sum(daily, 'outsideSeconds')
  };
}

function temperatureStatistics(monitor, period = 'all', timeZone, now = Date.now()) {
  const stats = limitStatistics(monitor, TEMPERATURE_NAMES, period, timeZone, now);
  return { average_temperature: stats.average, min_temperature: stats.min, max_temperature: stats.max, too_warm_count: stats.highCount, too_cold_count: stats.lowCount, outside_duration: stats.outside };
}

function rangeStatistics(monitor, period = 'all', timeZone, now = Date.now()) {
  const stats = limitStatistics(monitor, RANGE_NAMES, period, timeZone, now);
  return { average_value: stats.average, min_value: stats.min, max_value: stats.max, too_high_count: stats.highCount, too_low_count: stats.lowCount, outside_duration: stats.outside };
}

// The history of a Range monitor as points for a line: the last 24 hours, the last 7 days, or one point per day for the
// last 30. Each point is [time, average, min, max]; a stretch without readings is null, a gap in the line.
const CHART_SLOTS = { day: [24, 96], week: [7 * 24, 84] };
function rangeChart(monitor, period, timeZone, now = Date.now()) {
  const slots = CHART_SLOTS[period];
  const starts = slots
    ? Array.from({ length: slots[1] }, (_, index) => now - slots[0] * 3600000 + index * (slots[0] * 3600000 / slots[1]))
    : recentLocalDayStarts(new Date(now), 30, timeZone);
  const cells = starts.map(() => null);
  const add = (index, seconds, sum, min, max) => {
    const cell = (cells[index] ||= { seconds: 0, sum: 0, min, max });
    cell.seconds += seconds; cell.sum += sum; cell.min = Math.min(cell.min, min); cell.max = Math.max(cell.max, max);
  };
  const last = monitor.lastSample;
  // The last reading holds until now; it becomes a stored period only with the next one.
  const open = last && !monitor.silentSince && last.timestamp < now
    ? [{ startedAt: last.timestamp, endedAt: now, seconds: (now - last.timestamp) / 1000, minValue: last.value, maxValue: last.value, valueSeconds: last.value * (now - last.timestamp) / 1000 }] : [];
  let first = 0;
  for (const row of [...(monitor.periods || []), ...open]) {
    if (row.endedAt <= starts[0] || !(row.seconds > 0)) continue;
    while (first + 1 < starts.length && starts[first + 1] <= row.startedAt) first += 1;
    for (let index = first; index < starts.length && starts[index] < row.endedAt; index += 1) {
      const seconds = (Math.min(row.endedAt, starts[index + 1] ?? now) - Math.max(row.startedAt, starts[index])) / 1000;
      if (seconds > 0) add(index, seconds, (row.valueSeconds / row.seconds) * seconds, row.minValue, row.maxValue);
    }
  }
  if (!slots) {
    const byDate = new Map(starts.map((start, index) => [localDateKey(new Date(start), timeZone), index]));
    for (const day of monitor.dailySummaries || []) if (byDate.has(day.date) && day.seconds > 0) add(byDate.get(day.date), day.seconds, day.valueSeconds, day.minValue, day.maxValue);
  }
  const round = (value) => Math.round(value * 100) / 100;
  return cells.map((cell, index) => (cell ? [Math.round(starts[index]), round(cell.sum / cell.seconds), round(cell.min), round(cell.max)] : null));
}

// How far apart two voltage readings are, as a percent of their average — the usual way to describe a
// three-phase imbalance (e.g. "phase 2 is 6% above the others"), without needing a dedicated monitor type:
// it just compares two existing Voltage monitors' current readings. null when either is missing (no sample
// yet, or a monitor whose device stopped reporting).
function voltageImbalancePercent(voltageA, voltageB) {
  if (!Number.isFinite(voltageA) || !Number.isFinite(voltageB)) return null;
  const average = (voltageA + voltageB) / 2;
  if (average <= 0) return null;
  return Math.abs(voltageA - voltageB) / average * 100;
}

function suggestedThreshold(monitor) {
  return analyzeThreshold(monitor).suggestion || null;
}

// One canned sentence per monitor kind, built from the exact same stats functions
// each type's own "Get statistics" Flow card already calls — for a push notification or chat
// message without concatenating a dozen tokens by hand in the Flow itself. Unlike every other
// function in this file, this one needs to *resolve* an id across all 3 collections first, so
// it takes the store's raw data dicts (`{ monitors, voltageMonitors, stateMonitors }`) explicitly rather than a single already-looked-up monitor.
// `messages` is wordingFor(language).reportMessages; English when none is given.
function generateTextReport(rawId, rawPeriod, data, timeZone, now = Date.now(), messages = wordingFor('en').reportMessages) {
  const id = rawId && typeof rawId === 'object' ? (rawId.data?.id || rawId.id) : rawId;
  const period = ['day', 'week', 'month'].includes(rawPeriod) ? rawPeriod : 'day';
  const text = { period: messages[period === 'week' ? 'periodWeek' : period === 'month' ? 'periodMonth' : 'periodDay'] };
  const activityMonitor = data.monitors[id];
  if (activityMonitor) {
    const s = statistics(activityMonitor, period, timeZone, now);
    return renderMessage(messages.activity, { ...text, monitor: activityMonitor.name, cycles: s.cycle_count, energy: formatEnergy(num(s.total_energy)), active: humanDuration(num(s.active_duration)) });
  }
  const voltageMonitor = data.voltageMonitors[id];
  if (voltageMonitor) {
    const s = voltageStatistics(voltageMonitor, period, timeZone, now);
    return renderMessage(messages.voltage, {
      ...text, monitor: voltageMonitor.name, average: formatFixed(num(s.average_voltage), 1), min: formatFixed(num(s.min_voltage), 1), max: formatFixed(num(s.max_voltage), 1),
      incidents: (s.undervoltage_count || 0) + (s.overvoltage_count || 0)
    });
  }
  const temperatureMonitor = data.temperatureMonitors?.[id];
  if (temperatureMonitor) {
    const s = temperatureStatistics(temperatureMonitor, period, timeZone, now);
    if (s.min_temperature === null) return renderMessage(messages.temperatureNone, { ...text, monitor: temperatureMonitor.name });
    return renderMessage(messages.temperature, {
      ...text, monitor: temperatureMonitor.name, average: formatFixed(s.average_temperature, 1), min: formatFixed(s.min_temperature, 1), max: formatFixed(s.max_temperature, 1),
      outside: humanDuration(s.outside_duration)
    });
  }
  const rangeMonitor = data.rangeMonitors?.[id];
  if (rangeMonitor) {
    const s = rangeStatistics(rangeMonitor, period, timeZone, now);
    if (s.min_value === null) return renderMessage(messages.temperatureNone, { ...text, monitor: rangeMonitor.name });
    const reading = (value) => formatReading(value, rangeMonitor.unit);
    return renderMessage(messages.range, {
      ...text, monitor: rangeMonitor.name, average: reading(s.average_value), min: reading(s.min_value), max: reading(s.max_value), outside: humanDuration(s.outside_duration)
    });
  }
  const stateMonitor = data.stateMonitors[id];
  if (stateMonitor) {
    const s = stateStatistics(stateMonitor, period, timeZone, now);
    return renderMessage(messages.state, { ...text, monitor: stateMonitor.name, sessions: s.cycle_count, label: stateMonitor.trueLabel, duration: humanDuration(num(s.true_duration)) });
  }
  throw new Error('Monitor not found.');
}

module.exports = {
  MEDIAN_MIN_CYCLES, THRESHOLD_SUGGESTION_MIN_SAMPLES, THRESHOLD_SUGGESTION_MIN_GAP_RATIO,
  statistics, medianCycleDuration, periodTotals, periodStatistics, weeklyTrend, trendSummary, stateStatistics, voltageStatistics, temperatureStatistics, rangeStatistics, rangeChart,
  dailyBreakdown, stateDailyBreakdown, hoursSinceLastRun, standbyRanking, suggestedThreshold, analyzeThreshold, thresholdFromReadings, calibrationProgress, voltageImbalancePercent, generateTextReport
};
