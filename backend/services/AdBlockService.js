const braveShieldsRules = require('./BraveShieldsRules');

class AdBlockService {
  constructor() {
    this.blockedCount = 0;
    this.blockedDomains = new Map();
    this.shieldUpdateListeners = new Set();
    this.attachedSessions = new WeakSet();
  }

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

  resolveSourceUrl(details) {
    if (details?.initiator && typeof details.initiator === 'string' && details.initiator.startsWith('http')) {
      return details.initiator;
    }
    if (details?.referrer && typeof details.referrer === 'string' && details.referrer.startsWith('http')) {
      return details.referrer;
    }
    try {
      const wcUrl = details?.webContents?.getURL?.();
      if (wcUrl && wcUrl.startsWith('http')) return wcUrl;
    } catch (_) {}
    if (details?.resourceType === 'mainFrame') {
      return details.url;
    }
    return '';
  }

  // Attach webRequest interceptors to an Electron session using Brave adblock-rust engine
  attachToSession(targetSession) {
    if (!targetSession || !targetSession.webRequest) return;
    if (this.attachedSessions.has(targetSession)) return;
    this.attachedSessions.add(targetSession);

    braveShieldsRules.ensureInitialized({ aggressive: true });

    targetSession.webRequest.onBeforeRequest({ urls: ['*://*/*'] }, (details, callback) => {
      if (this.isAuthUrl(details.url)) {
        return callback({ cancel: false });
      }

      const sourceUrl = this.resolveSourceUrl(details);
      const evaluation = braveShieldsRules.evaluateRequest(
        details.url,
        sourceUrl,
        details.resourceType || 'other',
        details.method || 'GET'
      );

      if (evaluation.blocked) {
        this.blockedCount++;
        try {
          const host = new URL(details.url).hostname;
          this.blockedDomains.set(host, (this.blockedDomains.get(host) || 0) + 1);
        } catch (_) {}

        this.broadcast({
          count: this.blockedCount,
          url: details.url,
        });

        if (evaluation.redirect) {
          return callback({ redirectURL: evaluation.redirect });
        }
        return callback({ cancel: true });
      }

      if (evaluation.rewrittenUrl && evaluation.rewrittenUrl !== details.url) {
        return callback({ redirectURL: evaluation.rewrittenUrl });
      }

      callback({ cancel: false });
    });
  }

  getPagePayload(pageUrl) {
    return braveShieldsRules.getCosmeticResources(pageUrl);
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
      domains: Object.fromEntries(this.blockedDomains),
      engine: braveShieldsRules.getEngineStatus(),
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
