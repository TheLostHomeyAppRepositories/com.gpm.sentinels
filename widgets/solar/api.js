'use strict';

module.exports = {
  async getReport({ homey, query }) {
    return homey.app.inAppContext(() => homey.app.getSolarWidgetSummary(query.scope, query.period));
  }
};
