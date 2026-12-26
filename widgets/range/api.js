'use strict';

module.exports = {
  async getSummary({ homey, query }) {
    return homey.app.getRangeWidgetSummary(query.period);
  }
};
