'use strict';

// Temperature monitors: a fridge, a freezer or a room against a minimum and/or a maximum. Pure, like the other engines.
//
// It differs from the voltage engine in two ways. A reading outside the limits only counts after it has lasted
// `delayMinutes` (a door opened for a moment is not a fault). And a battery sensor can simply stop: the cold of a freezer
// flattens a battery fast. A reading older than `staleMinutes` therefore says nothing any more: the monitor turns to
// "no reading", no alert starts from it, and the time without readings is left out of the statistics.
const { HISTORY_RETENTION_MS } = require('./time');

const NORMAL = 'NORMAL';
const TOO_COLD = 'TOO_COLD';
const TOO_WARM = 'TOO_WARM';
const NO_READING = 'NO_READING';

// Readings in a row on the same side of the limits become one stored period per this long.
const TEMPERATURE_BUCKET_MS = 30 * 60 * 1000;

const isLimit = (value) => value !== null && value !== undefined;

function temperatureState(temperature, minTemperature, maxTemperature) {
  if (isLimit(minTemperature) && temperature < minTemperature) return TOO_COLD;
  if (isLimit(maxTemperature) && temperature > maxTemperature) return TOO_WARM;
  return NORMAL;
}

const delayMs = (monitor) => (monitor.delayMinutes || 0) * 60 * 1000;
const staleMs = (monitor) => (monitor.staleMinutes || 0) * 60 * 1000; // 0 = never

// What a person is shown: the alert state, unless there is no reading to judge by.
function displayState(monitor) { return !monitor.lastSample || monitor.silentSince ? NO_READING : monitor.state; }

class TemperatureEngine {
  // `timestamp` is when the sensor reported, not when the app heard of it. A reading that is not newer than the last one
  // (the value Homey still holds when the app starts) is ignored.
  processSample(monitor, { temperature, timestamp }) {
    const events = [];
    const previous = monitor.lastSample;
    if (previous && timestamp <= previous.timestamp) return events;
    if (previous) {
      const gap = timestamp - previous.timestamp;
      if (!staleMs(monitor) || gap <= staleMs(monitor)) this._addPeriod(monitor, previous, timestamp);
      else this._clearPending(monitor); // nobody knows what happened in between: the wait starts again
    }
    if (monitor.silentSince) {
      events.push({ type: 'reporting', temperature, timestamp, silentSince: monitor.silentSince });
      monitor.silentSince = null;
    }
    monitor.lastSample = { temperature, timestamp };
    this._evaluate(monitor, timestamp, events);
    return events;
  }

  // Judges the last reading again, after the limits changed.
  reevaluate(monitor, now) {
    const events = [];
    if (monitor.lastSample && !monitor.silentSince) this._evaluate(monitor, now, events);
    return events;
  }

  // Time passing on its own: a sensor that went silent, or a reading that has stayed outside long enough with no new one.
  tick(monitor, now) {
    const events = [];
    if (!monitor.lastSample || monitor.silentSince) return events;
    if (staleMs(monitor) && now - monitor.lastSample.timestamp > staleMs(monitor)) {
      monitor.silentSince = monitor.lastSample.timestamp;
      this._clearPending(monitor);
      events.push({ type: 'silent', temperature: monitor.lastSample.temperature, timestamp: now, silentSince: monitor.silentSince });
    } else if (monitor.pendingSince) this._evaluate(monitor, now, events);
    return events;
  }

  _clearPending(monitor) { monitor.pendingSince = null; monitor.pendingType = null; monitor.pendingMin = null; monitor.pendingMax = null; }

  _evaluate(monitor, now, events) {
    const { temperature } = monitor.lastSample;
    const next = temperatureState(temperature, monitor.minTemperature, monitor.maxTemperature);
    if (monitor.state !== NORMAL && next === monitor.state) {
      monitor.eventMin = Math.min(monitor.eventMin, temperature);
      monitor.eventMax = Math.max(monitor.eventMax, temperature);
    }
    if (next === monitor.state) { this._clearPending(monitor); return; }
    if (next === NORMAL) {
      const episode = this._closeEpisode(monitor, now);
      monitor.state = NORMAL;
      this._clearPending(monitor);
      events.push({ type: 'normalized', temperature, timestamp: now, previousEventType: episode.type, duration: episode.duration, minTemperature: episode.minTemperature, maxTemperature: episode.maxTemperature });
      return;
    }
    if (monitor.pendingType !== next) {
      monitor.pendingType = next;
      monitor.pendingSince = now;
      monitor.pendingMin = temperature;
      monitor.pendingMax = temperature;
    }
    monitor.pendingMin = Math.min(monitor.pendingMin, temperature);
    monitor.pendingMax = Math.max(monitor.pendingMax, temperature);
    if (now - monitor.pendingSince < delayMs(monitor)) return;
    if (monitor.state !== NORMAL) this._closeEpisode(monitor, monitor.pendingSince); // straight from one side to the other
    monitor.state = next;
    monitor.eventSince = monitor.pendingSince;
    monitor.eventMin = monitor.pendingMin;
    monitor.eventMax = monitor.pendingMax;
    this._clearPending(monitor);
    events.push({ type: 'started', eventType: next, temperature, timestamp: now, since: monitor.eventSince, limit: next === TOO_WARM ? monitor.maxTemperature : monitor.minTemperature });
  }

  _closeEpisode(monitor, endedAt) {
    const episode = { type: monitor.state, startedAt: monitor.eventSince, endedAt, duration: Math.max(0, (endedAt - monitor.eventSince) / 1000), minTemperature: monitor.eventMin, maxTemperature: monitor.eventMax };
    monitor.events = [...(monitor.events || []), episode].filter((event) => event.endedAt >= endedAt - HISTORY_RETENTION_MS);
    monitor.eventSince = null; monitor.eventMin = null; monitor.eventMax = null;
    return episode;
  }

  // The time from one reading to the next belongs to the first. The sum is weighted by time: sensors report on change, so
  // an average of readings would lean towards the moments the temperature moves.
  _addPeriod(monitor, sample, endedAt) {
    const { temperature, timestamp: startedAt } = sample;
    const seconds = (endedAt - startedAt) / 1000;
    const state = temperatureState(temperature, monitor.minTemperature, monitor.maxTemperature);
    monitor.periods ||= [];
    const last = monitor.periods[monitor.periods.length - 1];
    if (last && last.state === state && last.endedAt === startedAt && endedAt - last.startedAt < TEMPERATURE_BUCKET_MS) {
      last.endedAt = endedAt;
      last.seconds += seconds;
      last.minTemperature = Math.min(last.minTemperature, temperature);
      last.maxTemperature = Math.max(last.maxTemperature, temperature);
      last.temperatureSeconds += temperature * seconds;
    } else {
      monitor.periods.push({ startedAt, endedAt, seconds, state, minTemperature: temperature, maxTemperature: temperature, temperatureSeconds: temperature * seconds });
    }
  }
}

module.exports = { TEMPERATURE_BUCKET_MS, NORMAL, TOO_COLD, TOO_WARM, NO_READING, TemperatureEngine, temperatureState, displayState };
