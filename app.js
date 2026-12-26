'use strict';

const Homey = require('homey');
const SentinelStore = require('./lib/store');
const HomeyDeviceGateway = require('./lib/homey-device-gateway');
const { ActivityEngine } = require('./lib/activity-engine');
const { VoltageEngine } = require('./lib/voltage-engine');
const { TemperatureEngine } = require('./lib/temperature-engine');
const { RangeEngine } = require('./lib/range-engine');
const { isValidTimeZone, localTimeText } = require('./lib/time');
const { punctuationToAscii } = require('./lib/text');
const { DeviceDirectory } = require('./lib/device-directory');
const { openHistoryDb, removeOtherHistoryFiles } = require('./lib/history-db');
const { setDecimalComma } = require('./lib/message-template');
const { DEVICE_CACHE_REFRESH_MS, HISTORY_CONSOLIDATION_MS, STARTUP_GROUPS_DELAY_MS, STARTUP_CONSOLIDATION_DELAY_MS, EVENT_LOG_MAX, GROUP_POLL_INTERVAL_MS, AVAILABILITY_POLL_INTERVAL_MS, SAVE_DEBOUNCE_MS, TEMPERATURE_CHECK_MS, ZONE_REFRESH_MS, roundTokens } = require('./lib/app/constants');

// Regenerated on every commit (see scripts/write-build-info.js, .git/hooks/post-commit) — the
// app's own version stays 1.0.0 across every dev iteration, so without this a pasted log has no
// way to tell which commit actually produced it (confirmed live: a full day of crash logs
// turned out to be from a build several commits stale, because `homey app run -r` was never
// restarted after the fix landed). Missing entirely on a machine that never ran the stamp
// script — falls back to null fields, logged as "unknown" rather than throwing.
let buildInfo = null;
try { buildInfo = require('./build-info.json'); } catch (error) { /* not stamped yet */ }

class StatisticTrackerApp extends Homey.App {
  async onInit() {
    this._startedAt = Date.now();
    this.buildInfo = buildInfo;
    // The bulky series live in a SQLite file under /userdata, not in settings (see lib/history-db.js).
    // /userdata is served over plain HTTP on the LAN without authentication, so every row is encrypted with a key
    // kept in the app settings (which are not served), and the file gets a random
    // name that is generated once and remembered; if the database can't be opened the store falls back
    // to keeping the series in settings.
    const openedAt = Date.now();
    const historyFile = `/userdata/${this._historyFileName()}`;
    // A history file under another name belongs to app settings that were lost (and its key with them): it can never be read again.
    removeOtherHistoryFiles(historyFile, 'sentinels-', (message) => this.log(message));
    this._history = openHistoryDb(historyFile, { log: (message) => this.log(message), key: this._historyKey() });
    const loadingAt = Date.now();
    this.store = new SentinelStore(this.homey.settings, { history: this._history });
    await this.store.load();
    const loadedAt = Date.now();
    if (this.store.migratedFrom) this.log(`Storage migrated from ${this.store.migratedFrom}.`);
    this.store.warnings.forEach((warning) => this.log(`Storage warning: ${warning}`));
    setDecimalComma(this.store.getMessageSettings().decimalComma);
    this.log(`History storage: ${this._history ? `SQLite (${Math.round(this._history.sizeBytes() / 1024)} KB)` : 'settings key (SQLite unavailable)'}, opened in ${loadingAt - openedAt} ms, loaded in ${loadedAt - loadingAt} ms`);
    // The device list used to be persisted here; it now lives in memory only (see the gateway), and
    // the old copy would keep inflating every settings write.
    try { this.homey.settings.unset('deviceCache'); } catch (error) { /* nothing to remove */ }
    // Homey warns an app (up to a limit) before it stops it for memory or CPU: log each warning, so a problem shows in the log.
    // The latest one of each also shows in the Diagnostics tab of Settings.
    this.homey.on('memwarn', (payload) => { this._rememberWarning('memory', payload); this.log(`Homey memory warning ${payload?.count}/${payload?.limit}`); });
    this.homey.on('cpuwarn', (payload) => { this._rememberWarning('cpu', payload); this.log(`Homey CPU warning ${payload?.count}/${payload?.limit}`); });
    // In-memory only, deliberately not persisted — a per-monitor cooldown so a burst of rapid
    // samples (a device cycling its heating element on/off) can't re-run _suggestedThreshold's
    // sort over the whole periods[] array on every single one of them while still calibrating.
    this._lastCalibrationAttempt = new Map();
    this._calibrationAttempts = new Map();
    this._summaryCache = new Map();
    this._saveTimer = null;
    this.engine = new ActivityEngine();
    this.voltageEngine = new VoltageEngine();
    this.temperatureEngine = new TemperatureEngine();
    this.rangeEngine = new RangeEngine();
    this.gateway = new HomeyDeviceGateway(this.homey);
    // The full device list is read on demand only (Settings pickers, the Availability tab, Flow
    // autocompletes) — never at startup or on a timer: reading all devices grows the process by ~13 MB
    // for good on a Homey with 300 devices.
    this.directory = new DeviceDirectory({
      gateway: this.gateway,
      defer: (fn) => this.homey.setTimeout(fn, 0),
      log: (message) => this.log(message),
      error: (message, error) => this.error(message, error)
    });
    // Every trigger card hands its number tokens to the Flow rounded (3 decimals, like the message templates):
    // a kWh total summed from small steps otherwise shows up as 3.9199999999999997 in the Flow's own text.
    const trigger = (id) => {
      const card = this.homey.flow.getTriggerCard(id);
      const fire = card.trigger.bind(card);
      card.trigger = (tokens, state) => fire(roundTokens(tokens), state);
      return card;
    };
    this.cards = {
      started: trigger('activity_started'),
      finished: trigger('activity_finished'),
      calibrated: trigger('threshold_calibrated'),
      cyclesReached: trigger('activity_cycles_reached'),
      unusuallyLong: trigger('activity_cycle_unusually_long'),
      stillRunning: trigger('activity_still_running_long')
    };
    this.stateCards = {
      started: trigger('state_started'),
      finished: trigger('state_finished')
    };
    this.voltageCards = {
      undervoltage: trigger('voltage_undervoltage_detected'),
      overvoltage: trigger('voltage_overvoltage_detected'),
      normalized: trigger('voltage_returned_to_normal')
    };
    this.temperatureCards = {
      outOfRange: trigger('temperature_out_of_range'),
      normalized: trigger('temperature_returned_to_normal'),
      silent: trigger('temperature_sensor_silent'),
      noEffect: trigger('temperature_no_effect')
    };
    this.rangeCards = {
      outOfRange: trigger('range_out_of_range'),
      normalized: trigger('range_returned_to_normal'),
      silent: trigger('range_sensor_silent'),
      noEffect: trigger('range_no_effect')
    };
    this.zoneCards = { energyAbove: trigger('zone_energy_above') };
    this.groupCards = {
      mismatchDetected: trigger('group_mismatch_detected'),
      matchedAgain: trigger('group_matched_again')
    };
    this._groupLive = new Map(); // groupId -> live member values (see lib/app/groups.js)
    this._groupWatchGeneration = new Map(); // groupId -> how many times its watch was (re)started, so older retry loops stop
    this._groupMissing = new Map(); // groupId -> Map(deviceId -> polls in a row it was missing from Homey)
    this.availabilityCards = {
      unavailable: trigger('device_became_unavailable'),
      available: trigger('device_became_available'),
      batteryLow: trigger('device_battery_low'),
      batteryOk: trigger('device_battery_ok'),
      problem: trigger('device_problem_detected')
    };
    this._registerFlowCards();
    this._registerWidgets();
    const buildTag = buildInfo ? `${buildInfo.commit}${buildInfo.dirty ? '+dirty' : ''} (${buildInfo.subject || 'no subject'}, ${buildInfo.commitDate || 'unknown date'})` : 'unstamped — run `npm run stamp`';
    this.log(`Sentinels started — observation only, no device control. [build ${buildTag}] [node ${process.version}, sqlite ${process.versions.sqlite || 'n/a'}]`);

    // Device/network work happens in the background, on purpose: onInit must resolve and
    // the Flow cards above must be registered even if HomeyAPI is slow or unreachable —
    // otherwise the app never reports ready and no card shows up in the Flow editor at all.
    this.gateway.refreshSystemTimezone().catch((error) => this.error('Failed to detect system timezone', error));
    this._scheduleWithBackoff('System timezone refresh', () => this.gateway.refreshSystemTimezone(), DEVICE_CACHE_REFRESH_MS);
    // The start is spread out instead of doing everything at once: the monitors first, the groups' device reads and
    // subscriptions a little later, and the history consolidation (a few hundred ms of CPU in one go) last. Done
    // together they set off Homey's CPU warning on every start.
    this.homey.setTimeout(() => this._consolidateHistory(), STARTUP_CONSOLIDATION_DELAY_MS);
    this.homey.setInterval(() => this._consolidateHistory(), HISTORY_CONSOLIDATION_MS);
    this.homey.setTimeout(() => {
      Object.values(this.store.data.groups).forEach((group) => this._startGroupWatch(group));
      this._pollGroups().catch((error) => this.error('Failed to poll groups', error));
    }, STARTUP_GROUPS_DELAY_MS);
    this._scheduleWithBackoff('Group mismatch polling', () => this._pollGroups(), GROUP_POLL_INTERVAL_MS);
    // Right after the app starts some drivers haven't loaded their devices yet, so the first look at the
    // watchdogs waits (Settings -> Availability -> defaults) instead of raising alarms that clear themselves.
    const graceMs = this.store.getAvailabilitySettings().startupGraceMinutes * 60 * 1000;
    this.homey.setTimeout(() => {
      this._pollAvailabilityWatchdogs().catch((error) => this.error('Failed to poll availability watchdogs', error));
      this._scheduleWithBackoff('Availability watchdog polling', () => this._pollAvailabilityWatchdogs(), AVAILABILITY_POLL_INTERVAL_MS);
      this._scheduleAvailabilityScan(0);
    }, graceMs);
    // Resuming a monitor needs its device: right after a Homey reboot the apps start before the
    // devices are ready, so a failed attempt is retried with growing waits instead of leaving the
    // monitor silent until the next restart.
    for (const collection of ['monitors', 'voltageMonitors', 'stateMonitors', 'temperatureMonitors', 'rangeMonitors']) {
      Object.values(this.store.data[collection]).forEach((monitor) => this._resumeMonitor(collection, monitor));
    }
    this.homey.setInterval(() => this._checkTemperatureMonitors().catch((error) => this.error('Failed to check temperature monitors', error)), TEMPERATURE_CHECK_MS);
    this.homey.setInterval(() => this._checkRangeMonitors().catch((error) => this.error('Failed to check range monitors', error)), TEMPERATURE_CHECK_MS);
    Object.values(this.store.data.zoneMonitors).forEach((monitor) => this._startZoneMonitor(monitor));
    this.homey.setInterval(() => this._refreshZoneReadings().catch((error) => this.error('Failed to refresh zone readings', error)), ZONE_REFRESH_MS);
    this.log(this._startupSummary());
  }

  // Every error the app logs; the last one also shows in the Diagnostics tab of Settings.
  error(...args) {
    try { this._rememberError(args); } catch (error) { /* the Diagnostics tab must never stop an error from being logged */ }
    return super.error(...args);
  }

  // A plain setInterval calling something network-dependent (device cache, system timezone)
  // logs the exact same failure forever, at full frequency, if Homey's own API is unreachable
  // for hours — confirmed as a real annoyance during a network blip earlier this session.
  // Doubles the wait after each consecutive failure (capped at 8x the base interval) and drops
  // back to normal the moment a call succeeds again, so a real outage doesn't spam the log
  // while a brief hiccup still recovers on the very next regular tick. Also thins out the log
  // itself during a prolonged outage — full detail for the first few failures, then only every
  // 10th attempt — rather than silencing it (still need to know it's ongoing).
  _scheduleWithBackoff(label, fn, baseIntervalMs, maxIntervalMs = baseIntervalMs * 8) {
    let currentInterval = baseIntervalMs;
    let consecutiveFailures = 0;
    const tick = async () => {
      try {
        await fn();
        if (consecutiveFailures > 0) this.log(`${label} recovered after ${consecutiveFailures} failed attempt(s)`);
        consecutiveFailures = 0;
        currentInterval = baseIntervalMs;
      } catch (error) {
        consecutiveFailures += 1;
        if (consecutiveFailures <= 3 || consecutiveFailures % 10 === 0) this.error(`${label} failed (attempt ${consecutiveFailures})`, error);
        currentInterval = Math.min(currentInterval * 2, maxIntervalMs);
      }
      this.homey.setTimeout(tick, currentInterval);
    };
    this.homey.setTimeout(tick, baseIntervalMs);
  }

  // Coalesces rapid-fire saves from the sample hot path (see SAVE_DEBOUNCE_MS above) — any
  // number of calls while one is already pending just ride along on that same upcoming write,
  // since store.save() always persists the full current state regardless of what changed.
  _scheduleSave() {
    if (this._saveTimer) return;
    this._saveTimer = this.homey.setTimeout(() => {
      this._saveTimer = null;
      const startedAt = Date.now();
      const first = !this._savedOnce;
      this._savedOnce = true;
      this.store.save()
        // The first save after the start is always logged: it is the one that lands among the start's own work.
        .then(() => (first ? this.log(`first save in ${Date.now() - startedAt} ms`) : this._debug(() => [`saved in ${Date.now() - startedAt} ms`])))
        .catch((error) => this.error('Failed to save (debounced)', error));
    }, SAVE_DEBOUNCE_MS);
  }

  // The `timestamp` (ISO, UTC, for scripts) and `time` (local, for people) tokens every event trigger carries.
  _stamp(at = Date.now()) {
    return { timestamp: new Date(at).toISOString(), time: localTimeText(at, this._getTimezone()) };
  }

  // A line only when the detailed log is switched on in Settings (samples, saves, every Flow card run). `build`
  // returns the log arguments, so a sample costs no string while the switch is off.
  _debug(build) {
    if (this.store.data.logSettings?.verbose) this.log(...build());
  }

  // Flushes a still-pending debounced save immediately — without this, an app update/restart
  // landing inside the debounce window would silently drop whatever samples arrived since the
  // last write.
  // Runs `fn` from a timer instead of on the caller's stack. Routes of the app's Web API call this
  // around anything that talks to the Homey API: a call made from inside a route has been seen to
  // never resolve, and from a timer it runs in the same context as the Flow cards and onInit.
  inAppContext(fn) {
    return new Promise((resolve, reject) => {
      this.homey.setTimeout(() => { Promise.resolve().then(fn).then(resolve, reject); }, 0);
    });
  }

  // The key that encrypts the history database, made once and kept in the app settings (deleted only with the app,
  // like /userdata itself). A lost key costs the history, not the app: the rows read as unreadable and are rewritten.
  _historyKey() {
    let key = this.homey.settings.get('historyKey');
    if (typeof key !== 'string' || Buffer.from(key, 'base64').length !== 32) {
      key = require('crypto').randomBytes(32).toString('base64');
      this.homey.settings.set('historyKey', key);
    }
    return Buffer.from(key, 'base64');
  }

  _historyFileName() {
    let name = this.homey.settings.get('historyFile');
    if (!name) {
      name = `sentinels-${require('crypto').randomBytes(12).toString('hex')}.sqlite`;
      this.homey.settings.set('historyFile', name);
    }
    return name;
  }

  async onUninit() {
    if (this._saveTimer) {
      this.homey.clearTimeout(this._saveTimer);
      this._saveTimer = null;
      await this.store.save().catch((error) => this.error('Failed to save on shutdown', error));
    }
    try { this._history?.close(); } catch (error) { /* already closed */ }
  }

  _registerWidgets() {
    const widget = this.homey.dashboards.getWidget('sentinel');
    widget.registerSettingAutocompleteListener('monitorId', async (query) => this._monitorOrGroupAutocomplete(query));
    const overviewWidget = this.homey.dashboards.getWidget('overview');
    ['monitor1', 'monitor2', 'monitor3', 'monitor4', 'monitor5'].forEach((id) =>
      overviewWidget.registerSettingAutocompleteListener(id, async (query) => this._monitorOrGroupAutocomplete(query)));
  }

  // Homey sometimes stores the widget setting's full autocomplete result ({name, data:{id}}),
  // not just the id string it appears to be from the picker — unwrap defensively either way.
  // Called right alongside every real trigger (started/finished/under-/over-voltage/normalized)
  // — see the call sites in _handleActivityEvents/_handleStateEvents/
  // _handleVoltageEvents — with the exact message already rendered for that
  // Flow card's own `message` token, so there's nothing new to compute here. Not called for
  // 'continuity_pending' (not a real event yet) or the "used to be" Flow cards' own token
  // fallbacks (_startedSnapshot/_finishedSnapshot are just what a card returns when nothing
  // actually changed).
  _logEvent(message) {
    if (!message) return;
    this.store.data.eventLog ||= [];
    this.store.data.eventLog.push({ timestamp: Date.now(), message: punctuationToAscii(message) });
    if (this.store.data.eventLog.length > EVENT_LOG_MAX) this.store.data.eventLog.shift();
  }

  getRecentEvents(limit = 10) {
    return (this.store.data.eventLog || []).slice(-limit).reverse();
  }

  // homey.clock.getTimezone() isn't always trustworthy — confirmed returning "UTC" on
  // hardware whose actual region is set to Brazil, while Homey's own System Information
  // screen (backed by system.getInfo().timezone, cached via gateway.refreshSystemTimezone)
  // shows the real zone. The midnight cutoff for "day" statistics depends on getting this
  // right, so prefer the detected value over the unreliable clock manager, and still let the
  // user override either one explicitly as a last resort.
  _getTimezone() { return this.homey.settings.get('timezoneOverride') || this.gateway.getCachedSystemTimezone() || this.homey.clock.getTimezone(); }

  getTimezoneSettings() {
    return {
      override: this.homey.settings.get('timezoneOverride') || '',
      detected: this.gateway.getCachedSystemTimezone() || '',
      reported: this.homey.clock.getTimezone(),
      effective: this._getTimezone()
    };
  }

  setTimezoneOverride(timeZone) {
    const value = (timeZone || '').trim();
    if (value && !isValidTimeZone(value)) throw new Error(`"${value}" is not a valid IANA timezone (e.g. America/Sao_Paulo).`);
    this.homey.settings.set('timezoneOverride', value);
    return this.getTimezoneSettings();
  }

  // Collapses an autocomplete selection ({name, data:{id}}) down to something short and
  // readable for the log line, instead of dumping the whole nested object.
  _summarizeArgs(args) {
    const summary = {};
    for (const key of Object.keys(args || {})) {
      const value = args[key];
      summary[key] = (value && typeof value === 'object') ? (value.name ?? value.data?.id ?? value.id ?? JSON.stringify(value)) : value;
    }
    return summary;
  }
}

// The app's behaviour is split by concern under lib/app/. Each module exports plain methods that are
// mixed into the prototype, so they keep using `this` (store, gateway, homey) exactly as before.
Object.assign(StatisticTrackerApp.prototype, require('./lib/app/activity'));
Object.assign(StatisticTrackerApp.prototype, require('./lib/app/availability-scan'));
Object.assign(StatisticTrackerApp.prototype, require('./lib/app/availability-watchdogs'));
Object.assign(StatisticTrackerApp.prototype, require('./lib/app/diagnostics'));
Object.assign(StatisticTrackerApp.prototype, require('./lib/app/flow-alerts'));
Object.assign(StatisticTrackerApp.prototype, require('./lib/app/flow-cards'));
Object.assign(StatisticTrackerApp.prototype, require('./lib/app/groups'));
Object.assign(StatisticTrackerApp.prototype, require('./lib/app/housekeeping'));
Object.assign(StatisticTrackerApp.prototype, require('./lib/app/linked'));
Object.assign(StatisticTrackerApp.prototype, require('./lib/app/monitor-admin'));
Object.assign(StatisticTrackerApp.prototype, require('./lib/app/state'));
Object.assign(StatisticTrackerApp.prototype, require('./lib/app/summaries'));
Object.assign(StatisticTrackerApp.prototype, require('./lib/app/voltage'));
Object.assign(StatisticTrackerApp.prototype, require('./lib/app/temperature'));
Object.assign(StatisticTrackerApp.prototype, require('./lib/app/range'));
Object.assign(StatisticTrackerApp.prototype, require('./lib/app/limits'));
Object.assign(StatisticTrackerApp.prototype, require('./lib/app/zones'));

module.exports = StatisticTrackerApp;
