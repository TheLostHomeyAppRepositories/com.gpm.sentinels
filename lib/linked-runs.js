'use strict';

// What changes a sensor's value: a Temperature or Range monitor can be linked to whatever acts on it (an air conditioner,
// a pump, an extractor fan). Each run of that other thing is noted here, and from those runs alone the monitor learns
// what it usually does ("lowers it by 2.4 °C in an hour"), so nobody has to type a number to be told that it ran without
// effect. Pure, like the engines: the app says when a run starts and stops and calls checkRun once a minute.
const { median } = require('./activity-engine');

const MIN = 60 * 1000;
const RUNS_MAX = 50;
const USUAL_RUNS = 20; // only this many of the last runs count, so a new appliance or another season shows soon
// The value at the stop is read this long after it, once it has settled: water still moving in a tank, for one, puts an
// ultrasonic sensor several percent off.
const SETTLE_MS = 5 * MIN;
const CHECK_MINUTES = [15, 30, 60, 120]; // how long after the start the value is noted, while it still runs
const LEARN_RUNS = 5;
const CLEAR_SHARE = 0.8; // this share of the runs has to show the effect before a run without it means anything
const NO_EFFECT_RATIO = 0.25; // of the usual change
const RECENT_MS = 30 * MIN; // readings further apart than this are not taken together
const START_AGE_MS = 60 * MIN; // before a run the value hardly moves, and a sensor in a steady room may speak once an hour
const READINGS_MAX = 10;
// A reading noted for a moment of the run may be this old: half the time it has been on, so it shows the effect, and never
// more than half an hour. A sensor that has nothing newer yet is waited for just as long (at least ten minutes).
const freshFor = (minutes) => Math.min(RECENT_MS, (minutes / 2) * MIN);
const waitFor = (minutes) => Math.max(10, minutes / 2) * MIN;

// Kept beside the history, which only stores the extremes: one reading a minute, the last ten. A run is often reported a few
// minutes after it really began, and the value of that moment has to be among them.
function noteReading(monitor, value, timestamp) {
  const kept = monitor.recentReadings || [];
  const last = kept[kept.length - 1];
  if (last && timestamp <= last.timestamp) return; // the value Homey still holds when the app starts
  const sameMinute = last && Math.floor(last.timestamp / MIN) === Math.floor(timestamp / MIN);
  monitor.recentReadings = [...(sameMinute ? kept.slice(0, -1) : kept), { value, timestamp }].slice(-READINGS_MAX);
}

// The value at a moment: the middle one of the last three readings up to then when they are close together in time, so one
// absurd reading is outvoted, else the last. Null when that one is older than `maxAge` or from before `since`: a sensor
// that stopped still shows its last value, and that says nothing about now.
function steadyValue(monitor, at, { maxAge = START_AGE_MS, since = -Infinity } = {}) {
  if (monitor.silentSince) return null;
  const readings = (monitor.recentReadings || []).filter(({ timestamp }) => timestamp <= at && timestamp > since).slice(-3);
  const last = readings[readings.length - 1];
  if (!last || at - last.timestamp > maxAge) return null;
  return readings.length === 3 && at - readings[0].timestamp <= RECENT_MS && at - readings[1].timestamp <= maxAge ? median(readings.map(({ value }) => value)) : last.value;
}

const lastRun = (monitor) => monitor.runs?.[monitor.runs.length - 1];
const isRunning = (monitor) => lastRun(monitor)?.endedAt === null;

function runStarted(monitor, timestamp) {
  settleRun(monitor, timestamp, { force: true });
  const runs = (monitor.runs ||= []);
  runLost(monitor);
  runs.push({ startedAt: timestamp, startValue: steadyValue(monitor, timestamp), endedAt: null, endValue: null, settled: false, marks: {} });
  if (runs.length > RUNS_MAX) runs.splice(0, runs.length - RUNS_MAX);
}

function runFinished(monitor, timestamp) {
  if (isRunning(monitor)) lastRun(monitor).endedAt = timestamp;
}

// A stop the app did not see (it was not running): when it ended is not known, so that run has no value at the stop.
function runLost(monitor) {
  if (isRunning(monitor)) Object.assign(lastRun(monitor), { endedAt: lastRun(monitor).startedAt, settled: true });
}

// The appliance turned out not to be on, or cannot be reached: nothing about this run is certain, so it teaches nothing.
function runDiscarded(monitor) {
  if (isRunning(monitor)) monitor.runs.pop();
}

// Notes the value at the stop once the wait is over (or at once, when the next run already starts). Returns the run it
// completed, or null.
function settleRun(monitor, now, { force = false } = {}) {
  const last = lastRun(monitor);
  if (!last || last.settled || last.endedAt === null || (!force && now - last.endedAt < SETTLE_MS)) return null;
  last.settled = true;
  // An app that was off meanwhile finds the value of much later, which says nothing about the stop.
  if (now - last.endedAt <= 4 * SETTLE_MS) last.endValue = steadyValue(monitor, now, { maxAge: RECENT_MS });
  return last;
}

// The smallest change worth a sentence: below it, it is the sensor's own noise.
function smallestEffect(monitor, value) {
  if (String(monitor.capability).startsWith('measure_temperature')) return 0.5;
  return monitor.unit === '%' ? 2 : Math.abs(value) * 0.02;
}

// Whether a run started where the appliance usually brings the value anyway: a room that is already cold does not get
// colder, so that run neither teaches nor alerts.
const alreadyThere = (startValue, change, target) => (startValue - target) * Math.sign(change) > -Math.abs(change) * NO_EFFECT_RATIO;

function effectAfter(monitor, runs, minutes) {
  const noted = runs.filter((run) => Number.isFinite(run.startValue) && Number.isFinite(run.marks?.[minutes]));
  if (!noted.length) return { minutes, runs: 0, clear: false };
  const summary = (list) => ({ change: median(list.map((run) => run.marks[minutes] - run.startValue)), target: median(list.map((run) => run.marks[minutes])) });
  const first = summary(noted);
  const judged = noted.filter((run) => !alreadyThere(run.startValue, first.change, first.target));
  if (judged.length < LEARN_RUNS) return { minutes, runs: judged.length, clear: false };
  const { change, target } = summary(judged);
  const showing = judged.filter((run) => (run.marks[minutes] - run.startValue) / change >= NO_EFFECT_RATIO).length;
  return { minutes, runs: judged.length, change, target, clear: Math.abs(change) >= smallestEffect(monitor, target) && showing / judged.length >= CLEAR_SHARE };
}

// What the linked appliance usually does: `state` is 'learning' (with how many runs of `needed`), 'unclear' or 'known'.
// Of the moments with a clear effect it takes the first that has at least half of the largest one: soon enough to be of
// use, and not while the change has only just begun. `before` leaves out the run being judged.
function usualEffect(monitor, before = null) {
  const runs = (monitor.runs || []).filter((run) => run !== before).slice(-USUAL_RUNS);
  const all = CHECK_MINUTES.map((minutes) => effectAfter(monitor, runs, minutes));
  const clear = all.filter((effect) => effect.clear);
  const seen = Math.max(...all.map((effect) => effect.runs));
  if (!clear.length) return { state: seen < LEARN_RUNS ? 'learning' : 'unclear', runs: seen, needed: LEARN_RUNS };
  const largest = Math.max(...clear.map((effect) => Math.abs(effect.change)));
  const { change, minutes, target, runs: count } = clear.find((effect) => Math.abs(effect.change) >= largest / 2);
  return { state: 'known', runs: count, needed: LEARN_RUNS, change, minutes, target };
}

// The moments of the running run that can be noted now, with their value; null when the wait for a fresh reading is over.
function dueMarks(monitor, now) {
  const run = lastRun(monitor);
  if (!run || run.endedAt !== null) return [];
  return CHECK_MINUTES.flatMap((minutes) => {
    const late = now - run.startedAt - minutes * MIN;
    if (late < 0 || run.marks?.[minutes] !== undefined) return [];
    if (late > waitFor(minutes)) return [{ minutes, value: null }];
    const value = steadyValue(monitor, now, { maxAge: freshFor(minutes), since: run.startedAt });
    return value === null ? [] : [{ minutes, value }];
  });
}

// Once a minute while it runs: notes the value at each moment, and returns the event when this run did next to nothing
// of what is usual. A change the other way as large as half the usual one is an effect too (an air conditioner heating).
function checkRun(monitor, now) {
  const due = dueMarks(monitor, now);
  if (!due.length) return null;
  const run = lastRun(monitor);
  run.marks = { ...run.marks, ...Object.fromEntries(due.map(({ minutes, value }) => [minutes, value])) };
  const usual = usualEffect(monitor, run);
  const value = usual.state === 'known' ? due.find(({ minutes }) => minutes === usual.minutes)?.value ?? null : null;
  if (value === null || !Number.isFinite(run.startValue) || alreadyThere(run.startValue, usual.change, usual.target)) return null;
  const change = value - run.startValue;
  const ratio = change / usual.change;
  if (ratio >= NO_EFFECT_RATIO || ratio <= -0.5) return null;
  return { type: 'no_effect', value, startValue: run.startValue, change, usualChange: usual.change, minutes: Math.floor((now - run.startedAt) / MIN), timestamp: now };
}

function runStatistics(monitor) {
  const runs = (monitor.runs || []).slice(-USUAL_RUNS);
  const usual = (key) => { const values = runs.map((run) => run[key]).filter(Number.isFinite); return values.length ? median(values) : null; };
  return { runCount: (monitor.runs || []).length, usualStart: usual('startValue'), usualStop: usual('endValue') };
}

module.exports = { SETTLE_MS, RUNS_MAX, LEARN_RUNS, CHECK_MINUTES, noteReading, steadyValue, isRunning, runStarted, runFinished, runLost, runDiscarded, settleRun, dueMarks, checkRun, usualEffect, runStatistics };
