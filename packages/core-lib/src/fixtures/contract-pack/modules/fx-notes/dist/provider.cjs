exports.version = 1;
exports.createDashboardProvider = () => ({
  readSource: async () => ({ rows: [], cached: false }),
  cachedSource: () => null,
});
