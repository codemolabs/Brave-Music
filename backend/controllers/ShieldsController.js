const adBlockService = require('../services/AdBlockService');
const permissionPolicy = require('../services/PermissionPolicy');

class ShieldsController {
  getStats() {
    return adBlockService.getStats();
  }

  getPagePayload(pageUrl) {
    if (!permissionPolicy.isTrustedStreamingOrigin(pageUrl)) {
      return {
        cssText: '',
        injectedScript: '',
        hideSelectors: [],
        proceduralActions: [],
        native: false,
        aggressive: true,
      };
    }
    return adBlockService.getPagePayload(pageUrl);
  }

  recordAdBlocked(event, { count, source } = {}) {
    return adBlockService.recordAdBlocked(count, source);
  }

  resetStats() {
    return adBlockService.resetStats();
  }
}

module.exports = new ShieldsController();
