'use strict';

// Which triggers of this app the user's Flows have for each monitor, zone and group, for the lists in Settings. Homey tells
// an app how its own cards are filled in (getArgumentValues), so this needs no access to the Flows themselves; it does not
// say which Flow a card is in. Methods are mixed into StatisticTrackerApp's prototype (see app.js), so `this` is the app.
const { ANY, SUMMARY_CACHE_MS } = require('./constants');
const { pickedIds } = require('../pick-several');

const isSet = (value) => value !== null && value !== undefined;
const hasLimit = (min, max) => (monitor) => isSet(monitor[min]) || isSet(monitor[max]);
const hasAppliance = (monitor) => isSet(monitor.linkedMonitorId);

const CYCLE_CARDS = [['cards', 'cyclesReached'], ['cards', 'unusuallyLong'], ['cards', 'stillRunning']];
const limitCards = (cards, limited) => [[cards, 'outOfRange', limited], [cards, 'normalized', limited], [cards, 'silent'], [cards, 'noEffect', hasAppliance]];

// Per collection of the store: [app property with the cards, card, whether it can fire for a monitor (always when left out)].
// The card names are what Settings gets; it has a label for each (FLOW_ALERT_LABELS in settings/monitors.js).
const ALERTS = {
  monitors: [['cards', 'started'], ['cards', 'finished'], ...CYCLE_CARDS, ['cards', 'calibrated']],
  stateMonitors: [['stateCards', 'started'], ['stateCards', 'finished'], ...CYCLE_CARDS],
  voltageMonitors: [['voltageCards', 'undervoltage'], ['voltageCards', 'overvoltage'], ['voltageCards', 'normalized']],
  temperatureMonitors: limitCards('temperatureCards', hasLimit('minTemperature', 'maxTemperature')),
  rangeMonitors: limitCards('rangeCards', hasLimit('minValue', 'maxValue')),
  zoneMonitors: [['zoneCards', 'energyAbove', (monitor) => isSet(monitor.energyLimit)]],
  groups: [['groupCards', 'mismatchDetected'], ['groupCards', 'matchedAgain']]
};

module.exports = {
  // { <id>: [{ card, any }] }: `any` when only a card set to "Any ..." covers it. An empty list means no Flow does.
  getFlowAlerts() { return this._cached('flow-alerts', SUMMARY_CACHE_MS, () => this._readFlowAlerts()); },

  async _readFlowAlerts() {
    const reads = new Map(); // card -> the ids its Flows picked; a card shared by two kinds is asked once
    const pickedIn = (card) => {
      if (!reads.has(card)) reads.set(card, card.getArgumentValues().then((flows) => new Set((flows || []).flatMap((args) => pickedIds(args.monitor || args.group)))));
      return reads.get(card);
    };
    const alerts = {};
    for (const [collection, cards] of Object.entries(ALERTS)) {
      const items = Object.values(this.store.data[collection] || {});
      if (!items.length) continue;
      const picks = await Promise.all(cards.map(([property, name]) => pickedIn(this[property][name])));
      for (const item of items) {
        alerts[item.id] = cards.flatMap(([, card, applies], index) => {
          const own = picks[index].has(item.id);
          return (own || picks[index].has(ANY)) && (!applies || applies(item)) ? [{ card, any: !own }] : [];
        });
      }
    }
    return alerts;
  }
};
