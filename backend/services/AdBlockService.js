const config = require('../config/appConfig');
const braveShieldsRules = require('./BraveShieldsRules');

class AdBlockService {
  constructor() {
    this.blockedCount = 0;
    this.blockedDomains = new Map();
    this.shieldUpdateListeners = new Set();
  }

  // Register listener for shield counter updates
  onUpdate(callback) {
    this.shieldUpdateListeners.add(callback);
    return () => this.shieldUpdateListeners.delete(callback);
  }

  broadcast(details) {
    for (const listener of this.shieldUpdateListeners) {
      try {
        listener(details);
      } catch (e) {
        console.error('[AdBlockService] Listener error:', e.message);
      }
    }
  }

  isAuthUrl(targetUrl) {
    return braveShieldsRules.isAuthUrl(targetUrl);
  }

  // Attach webRequest interceptors to an Electron session using Brave rules
  attachToSession(targetSession) {
    if (!targetSession || !targetSession.webRequest) return;

    // Block advertising and tracking URLs while preserving auth, CAPTCHA, and Spotify infra
    targetSession.webRequest.onBeforeRequest({ urls: ['*://*/*'] }, (details, callback) => {
      // 1. NEVER block, cancel, or inspect any authentication, CAPTCHA, or login flows
      if (this.isAuthUrl(details.url)) {
        return callback({ cancel: false });
      }

      if (braveShieldsRules.isUrlBlocked(details.url)) {
        this.blockedCount++;

        try {
          const parsedUrl = new URL(details.url);
          const host = parsedUrl.hostname;
          this.blockedDomains.set(host, (this.blockedDomains.get(host) || 0) + 1);
        } catch (e) {}

        this.broadcast({
          count: this.blockedCount,
          url: details.url
        });

        return callback({ cancel: true });
      }

      callback({ cancel: false });
    });
  }

  recordAdBlocked(count = 1, source = 'in-page') {
    const inc = typeof count === 'number' && count > 0 ? count : 1;
    this.blockedCount += inc;
    const domainKey = String(source || 'in-page');
    this.blockedDomains.set(domainKey, (this.blockedDomains.get(domainKey) || 0) + inc);
    this.broadcast({
      count: this.blockedCount,
      url: domainKey
    });
    return this.getStats();
  }

  getStats() {
    return {
      totalBlocked: this.blockedCount,
      domains: Object.fromEntries(this.blockedDomains)
    };
  }

  resetStats() {
    this.blockedCount = 0;
    this.blockedDomains.clear();
    this.broadcast({ count: 0, url: '' });
    return { success: true };
  }
}

module.exports = new AdBlockService();
