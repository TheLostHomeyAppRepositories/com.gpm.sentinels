'use strict';

// The engine behind the Temperature and Range monitors: a reading against a minimum and/or a maximum. Pure, like the
// other engines. The two kinds differ only in the names of their fields and states, which `names` gives:
//   value ('temperature'), min and max ('minTemperature', the limits and the extremes of a period or an event),
//   sum ('temperatureSeconds', the time-weighted sum of a period), low and high (the states), bucketMs.
//
// It differs from the voltage engine in two ways. A reading outside the limits only counts after it has lasted
// `delayMinutes` (a door opened for a moment is not a fault). And a battery sensor can simply stop: the cold of a freezer
// flattens a battery fast. A reading older than `staleMinutes` therefore says nothing any more: the monitor turns to
// "no reading", no alert starts from it, and the time without readings is left out of the statistics.
const { HISTORY_RETENTION_MS } = require('./time');

const NORMAL = 'NORMAL';
const NO_READING = 'NO_READING';

const isLimit = (value) => value !== null && value !== undefined;

const delayMs = (monitor) => (monitor.delayMinutes || 0) * 60 * 1000;
const staleMs = (monitor) => (monitor.staleMinutes || 0) * 60 * 1000; // 0 = never

// What a person is shown: the alert state, unless there is no reading to judge by.
function displayState(monitor) { return !monitor.lastSample || monitor.silentSince ? NO_READING : monitor.state; }

class LimitEngine {
  // `names.bucketMs`: readings in a row on the same side of the limits become one stored period per this long.
  constructor(names) { this.names = names; }

  stateFor(monitor, value) {
    const { min, max, low, high } = this.names;
    if (isLimit(monitor[min]) && value < monitor[min]) return low;
    if (isLimit(monitor[max]) && value > monitor[max]) return high;
    return NORMAL;
  }

  // `timestamp` is when the sensor reported, not when the app heard of it. A reading that is not newer than the last one
  // (the value Homey still holds when the app starts) is ignored.
  processSample(monitor, sample) {
    const { timestamp } = sample;
    const value = sample[this.names.value];
    const events = [];
    const previous = monitor.lastSample;
    if (previous && timestamp <= previous.timestamp) return events;
    if (previous) {
      const gap = timestamp - previous.timestamp;
      if (!staleMs(monitor) || gap <= staleMs(monitor)) this._addPeriod(monitor, previous, timestamp);
      else this._clearPending(monitor); // nobody knows what happened in between: the wait starts again
    }
    if (monitor.silentSince) {
      events.push({ type: 'reporting', [this.names.value]: value, timestamp, silentSince: monitor.silentSince });
      monitor.silentSince = null;
    }
    monitor.lastSample = { [this.names.value]: value, timestamp };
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
      events.push({ type: 'silent', [this.names.value]: monitor.lastSample[this.names.value], timestamp: now, silentSince: monitor.silentSince });
    } else if (monitor.pendingSince) this._evaluate(monitor, now, events);
    return events;
  }

  _clearPending(monitor) { monitor.pendingSince = null; monitor.pendingType = null; monitor.pendingMin = null; monitor.pendingMax = null; }

  _evaluate(monitor, now, events) {
    const { value: valueKey, min, max, high } = this.names;
    const value = monitor.lastSample[valueKey];
    const next = this.stateFor(monitor, value);
    if (monitor.state !== NORMAL && next === monitor.state) {
      monitor.eventMin = Math.min(monitor.eventMin, value);
      monitor.eventMax = Math.max(monitor.eventMax, value);
    }
    if (next === monitor.state) { this._clearPending(monitor); return; }
    if (next === NORMAL) {
      const episode = this._closeEpisode(monitor, now);
      monitor.state = NORMAL;
      this._clearPending(monitor);
      events.push({ type: 'normalized', [valueKey]: value, timestamp: now, previousEventType: episode.type, duration: episode.duration, [min]: episode[min], [max]: episode[max] });
      return;
    }
    if (monitor.pendingType !== next) {
      monitor.pendingType = next;
      monitor.pendingSince = now;
      monitor.pendingMin = value;
      monitor.pendingMax = value;
    }
    monitor.pendingMin = Math.min(monitor.pendingMin, value);
    monitor.pendingMax = Math.max(monitor.pendingMax, value);
    if (now - monitor.pendingSince < delayMs(monitor)) return;
    if (monitor.state !== NORMAL) this._closeEpisode(monitor, monitor.pendingSince); // straight from one side to the other
    monitor.state = next;
    monitor.eventSince = monitor.pendingSince;
    monitor.eventMin = monitor.pendingMin;
    monitor.eventMax = monitor.pendingMax;
    this._clearPending(monitor);
    events.push({ type: 'started', eventType: next, [valueKey]: value, timestamp: now, since: monitor.eventSince, limit: monitor[next === high ? max : min] });
  }

  _closeEpisode(monitor, endedAt) {
    const { min, max } = this.names;
    const episode = { type: monitor.state, startedAt: monitor.eventSince, endedAt, duration: Math.max(0, (endedAt - monitor.eventSince) / 1000), [min]: monitor.eventMin, [max]: monitor.eventMax };
    monitor.events = [...(monitor.events || []), episode].filter((event) => event.endedAt >= endedAt - HISTORY_RETENTION_MS);
    monitor.eventSince = null; monitor.eventMin = null; monitor.eventMax = null;
    return episode;
  }

  // The time from one reading to the next belongs to the first. The sum is weighted by time: sensors report on change, so
  // an average of readings would lean towards the moments the value moves.
  _addPeriod(monitor, sample, endedAt) {
    const { value: valueKey, min, max, sum, bucketMs } = this.names;
    const startedAt = sample.timestamp;
    const value = sample[valueKey];
    const seconds = (endedAt - startedAt) / 1000;
    const state = this.stateFor(monitor, value);
    monitor.periods ||= [];
    const last = monitor.periods[monitor.periods.length - 1];
    if (last && last.state === state && last.endedAt === startedAt && endedAt - last.startedAt < bucketMs) {
      last.endedAt = endedAt;
      last.seconds += seconds;
      last[min] = Math.min(last[min], value);
      last[max] = Math.max(last[max], value);
      last[sum] += value * seconds;
    } else {
      monitor.periods.push({ startedAt, endedAt, seconds, state, [min]: value, [max]: value, [sum]: value * seconds });
    }
  }
}

module.exports = { NORMAL, NO_READING, LimitEngine, displayState };
