'use strict';

module.exports = {
  async getSummary({ homey, query }) {
    return homey.app.getZoneWidgetSummary(query.period);
  }
};
