/**
 * Brave Shields Proactive Ad & Glitch Prevention Engine
 *
 * Runs at document_start in guest webviews (YouTube Music & Spotify).
 * Pairs native Brave adblock-rust (0.14.0 Aggressive mode) scriptlets &
 * cosmetics with self-contained World-0 player/network guards.
 */

function hostMatchesRoot(host, root) {
  return host === root || host.endsWith(`.${root}`);
}

function isShieldBypassUrl(hostname, href) {
  const h = (hostname || '').toLowerCase();
  const matchRoot = (val, root) => val === root || val.endsWith(`.${root}`);
  let parsed = null;
  try {
    parsed = new URL(href);
  } catch (_) {
    return false;
  }
  const pathname = (parsed.pathname || '').toLowerCase();

  if (
    /^accounts\.google\.[a-z.]{2,6}$/.test(h) ||
    h === 'accounts.youtube.com' ||
    /^myaccount\.google\.[a-z.]{2,6}$/.test(h) ||
    h === 'consent.google.com' ||
    h === 'gds.google.com' ||
    h === 'apis.google.com' ||
    h === 'oauth2.googleapis.com' ||
    h === 'identitytoolkit.googleapis.com' ||
    h === 'securetoken.googleapis.com' ||
    h === 'challenges.cloudflare.com' ||
    h === 'appleid.apple.com' ||
    h === 'login.live.com' ||
    h === 'accounts.spotify.com' ||
    h === 'challenge.spotify.com' ||
    matchRoot(h, 'gstatic.com') ||
    matchRoot(h, 'recaptcha.net') ||
    matchRoot(h, 'hcaptcha.com') ||
    matchRoot(h, 'arkoselabs.com') ||
    matchRoot(h, 'funcaptcha.com') ||
    matchRoot(h, 'geetest.com')
  ) {
    return true;
  }

  if (/^(?:www\.)?google\.[a-z.]{2,6}$/.test(h) && pathname.startsWith('/recaptcha')) return true;
  if (matchRoot(h, 'cloudflare.com') && (pathname.startsWith('/cdn-cgi/challenge') || pathname.includes('/turnstile'))) return true;
  if ((h === 'facebook.com' || h === 'www.facebook.com' || h === 'm.facebook.com') &&
      (pathname.startsWith('/login') || /^\/(?:v[\d.]+\/)?dialog\/oauth/.test(pathname))) return true;
  if ((h === 'open.spotify.com' || h === 'www.spotify.com' || h === 'spotify.com') &&
      (pathname.startsWith('/login') || pathname.startsWith('/signup') || pathname.startsWith('/authorize') || pathname.startsWith('/oauth'))) {
    return true;
  }
  if ((h === 'music.youtube.com' || h === 'www.youtube.com' || h === 'youtube.com') &&
      (pathname.startsWith('/signin') || pathname.startsWith('/servicelogin'))) {
    return true;
  }
  return false;
}

function runShields(nativePayload) {
  if (window.top !== window.self) return;
  if (window.__BRAVE_SHIELDS_INITIALIZED__) return;

  const isBypassUrl = (hostname, href) => {
    const h = (hostname || '').toLowerCase();
    const matchRoot = (val, root) => val === root || val.endsWith(`.${root}`);
    let parsed = null;
    try {
      parsed = new URL(href);
    } catch (_) {
      return false;
    }
    const pathname = (parsed.pathname || '').toLowerCase();

    if (
      /^accounts\.google\.[a-z.]{2,6}$/.test(h) ||
      h === 'accounts.youtube.com' ||
      /^myaccount\.google\.[a-z.]{2,6}$/.test(h) ||
      h === 'consent.google.com' ||
      h === 'gds.google.com' ||
      h === 'apis.google.com' ||
      h === 'oauth2.googleapis.com' ||
      h === 'identitytoolkit.googleapis.com' ||
      h === 'securetoken.googleapis.com' ||
      h === 'challenges.cloudflare.com' ||
      h === 'appleid.apple.com' ||
      h === 'login.live.com' ||
      h === 'accounts.spotify.com' ||
      h === 'challenge.spotify.com' ||
      matchRoot(h, 'gstatic.com') ||
      matchRoot(h, 'recaptcha.net') ||
      matchRoot(h, 'hcaptcha.com') ||
      matchRoot(h, 'arkoselabs.com') ||
      matchRoot(h, 'funcaptcha.com') ||
      matchRoot(h, 'geetest.com')
    ) {
      return true;
    }

    if (/^(?:www\.)?google\.[a-z.]{2,6}$/.test(h) && pathname.startsWith('/recaptcha')) return true;
    if (matchRoot(h, 'cloudflare.com') && (pathname.startsWith('/cdn-cgi/challenge') || pathname.includes('/turnstile'))) return true;
    if ((h === 'facebook.com' || h === 'www.facebook.com' || h === 'm.facebook.com') &&
        (pathname.startsWith('/login') || /^\/(?:v[\d.]+\/)?dialog\/oauth/.test(pathname))) return true;
    if ((h === 'open.spotify.com' || h === 'www.spotify.com' || h === 'spotify.com') &&
        (pathname.startsWith('/login') || pathname.startsWith('/signup') || pathname.startsWith('/authorize') || pathname.startsWith('/oauth'))) {
      return true;
    }
    if ((h === 'music.youtube.com' || h === 'www.youtube.com' || h === 'youtube.com') &&
        (pathname.startsWith('/signin') || pathname.startsWith('/servicelogin'))) {
      return true;
    }
    return false;
  };

  const hostname = (window.location.hostname || '').toLowerCase();
  const href = (window.location.href || '').toLowerCase();

  // 1. NEVER execute shields on authentication, OAuth, Cloudflare, or CAPTCHA pages
  if (isBypassUrl(hostname, href)) {
    return;
  }

  // 2. Only run on streaming media players (music.youtube.com, youtube.com, open.spotify.com)
  const isYouTube = (hostname === 'youtube.com' || hostname.endsWith('.youtube.com')) && !hostname.startsWith('accounts.');
  const isSpotify = (hostname === 'spotify.com' || hostname.endsWith('.spotify.com')) && !isBypassUrl(hostname, window.location.href);

  if (!isYouTube && !isSpotify) {
    return;
  }

  window.__BRAVE_SHIELDS_INITIALIZED__ = true;
  window.__BRAVE_SHIELDS_ENGINE__ = nativePayload && nativePayload.native ? 'adblock-rust-aggressive' : 'js-shields';

  let pendingShieldPingTimer = null;
  let queuedShieldCount = 0;
  let queuedShieldDetail = '';

  function notifyBlocked(detail) {
    try {
      window.__BRAVE_SHIELDS_BLOCKED_COUNT__ = (window.__BRAVE_SHIELDS_BLOCKED_COUNT__ || 0) + 1;
      queuedShieldCount += 1;
      queuedShieldDetail = detail || queuedShieldDetail || 'in-page';
      if (!pendingShieldPingTimer) {
        pendingShieldPingTimer = setTimeout(() => {
          pendingShieldPingTimer = null;
          const count = queuedShieldCount || 1;
          const payload = queuedShieldDetail || 'in-page';
          queuedShieldCount = 0;
          queuedShieldDetail = '';
          const guestHandler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.braveGuest;
          if (guestHandler && typeof guestHandler.postMessage === 'function') {
            guestHandler.postMessage(JSON.stringify({
              type: 'shield_blocked',
              count,
              detail: payload
            }));
          } else if (window.braveMusicProvider && typeof window.braveMusicProvider.send === 'function') {
            window.braveMusicProvider.send({
              type: 'shield_blocked',
              count,
              detail: payload
            });
          } else {
            console.debug('[BRAVE_SHIELD_BLOCKED]', count, payload);
          }
        }, 120);
      }
    } catch (_) {}
  }

  // ========================================================================
  // 0. TELEMETRY & BEACON SHIELD
  // ========================================================================
  try {
    window.ga = window.ga || function() {};
    window.gtag = window.gtag || function() {};
    window.dataLayer = window.dataLayer || [];

    if (navigator && navigator.sendBeacon) {
      const origBeacon = navigator.sendBeacon;
      navigator.sendBeacon = function(url) {
        if (typeof url === 'string' && (
          url.includes('google-analytics') ||
          url.includes('analytics') ||
          url.includes('telemetry') ||
          url.includes('log_event') ||
          url.includes('doubleclick') ||
          url.includes('/stats/ads') ||
          url.includes('scorecardresearch')
        )) {
          notifyBlocked('Ad telemetry beacon blocked');
          return true;
        }
        return origBeacon.apply(this, arguments);
      };
    }

    window.addEventListener('error', (event) => {
      const msg = String(event && (event.message || (event.error && event.error.message)) || '');
      if (msg.includes('React error #421') || msg.includes('Google Analytics') || msg.includes('robustness level')) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return true;
      }
    }, true);

    window.addEventListener('unhandledrejection', (event) => {
      const reason = String(event && (event.reason && (event.reason.message || event.reason)) || '');
      if (reason.includes('Google Analytics') || reason.includes('Analytics') || reason.includes('421')) {
        event.preventDefault();
      }
    }, true);
  } catch (_) {}

  // ========================================================================
  // POPUP & FALLBACK REDIRECT SHIELD
  // ========================================================================
  try {
    const origWindowOpen = window.open;
    window.open = function(url) {
      if (typeof url === 'string') {
        const lower = url.toLowerCase();
        if (
          lower.startsWith('spotify:') ||
          lower.includes('support.spotify.com') ||
          lower.includes('fallback=getapp') ||
          lower.includes('app_open_trigger') ||
          lower.includes('spotify.com/redirect') ||
          lower.includes('spotify.com/download')
        ) {
          notifyBlocked('Suppressed Spotify window.open: ' + url);
          return null;
        }
      }
      return origWindowOpen ? origWindowOpen.apply(this, arguments) : null;
    };

    document.addEventListener('click', (e) => {
      const a = e.target && e.target.closest ? e.target.closest('a') : null;
      if (a && a.href) {
        const lowerHref = a.href.toLowerCase();
        if (
          lowerHref.startsWith('spotify:') ||
          lowerHref.includes('support.spotify.com') ||
          lowerHref.includes('fallback=getapp')
        ) {
          e.preventDefault();
          e.stopPropagation();
          notifyBlocked('Blocked Spotify anchor redirect: ' + a.href);
        }
      }
    }, true);
  } catch (_) {}

  // ========================================================================
  // 1. GLOBAL COSMETIC STYLING (Brave adblock-rust + curated streaming selectors)
  // ========================================================================
  function injectCosmetics() {
    let cssRules = (nativePayload && typeof nativePayload.cssText === 'string' && nativePayload.cssText)
      ? nativePayload.cssText
      : '';

    if (!cssRules) {
      if (isYouTube) {
        cssRules = [
          '.ytp-ad-overlay-container',
          '.ytp-ad-message-container',
          '.ytp-ad-progress-list',
          '.ytp-ad-preview-container',
          '.ytp-ad-player-overlay',
          '.ytp-ad-player-overlay-flyout-cta',
          '.ytp-ad-action-interstitial',
          '.ytp-ad-text-overlay',
          'ytd-promoted-sparkles-web-renderer',
          'ytd-banner-promo-renderer',
          'ytmusic-player-bar[is-ad]',
          'ytd-display-ad-renderer',
          'ytd-statement-banner-renderer',
          'ytd-in-feed-ad-layout-renderer',
          '#mealbar-promo-renderer',
          'ytmusic-upsell-dialog-renderer',
          'ytmusic-mealbar-promo-renderer',
          'ytd-merch-shelf-renderer',
          'ytd-ad-slot-renderer'
        ].join(',\n') + ' { display: none !important; visibility: hidden !important; opacity: 0 !important; pointer-events: none !important; }';
      } else if (isSpotify) {
        cssRules = [
          '.Root__globalNav [data-testid="upgrade-button"]',
          '[aria-label="Upgrade to Premium"]',
          '.main-leaderboardComponent-container',
          '.desktop-banner-wrapper',
          '[data-testid="banner-container"]',
          '[data-testid="ad-leaderboard"]',
          '.sponsor-container',
          '.main-leaderboard-container',
          '.Root__top-bar-ad',
          '.Root__ads-container',
          'div[data-testid="top-bar-ad"]',
          'div[data-testid="upgrade-button"]',
          'button[data-testid="upgrade-button"]',
          '[data-testid="upgrade-modal"]',
          '[data-testid="protected-content-banner"]',
          '[data-testid="get-app-modal"]',
          '[data-testid="download-cta"]'
        ].join(',\n') + ' { display: none !important; visibility: hidden !important; opacity: 0 !important; pointer-events: none !important; }';
      }
    }

    const smoothScrollRules = `
body {
  -webkit-font-smoothing: antialiased !important;
  -moz-osx-font-smoothing: grayscale !important;
}
::-webkit-scrollbar {
  width: 7px !important;
  height: 7px !important;
}
::-webkit-scrollbar-track {
  background: transparent !important;
}
::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.14) !important;
  border-radius: 6px !important;
}
::-webkit-scrollbar-thumb:hover {
  background: rgba(255, 255, 255, 0.28) !important;
}
`;
    cssRules += '\n' + smoothScrollRules;

    const style = document.createElement('style');
    style.id = 'brave-shields-injected-cosmetics';
    style.textContent = cssRules;

    const target = document.head || document.documentElement;
    if (target) {
      target.appendChild(style);
    } else {
      const obs = new MutationObserver(() => {
        const t = document.head || document.documentElement;
        if (t) {
          t.appendChild(style);
          obs.disconnect();
        }
      });
      obs.observe(document, { childList: true });
    }
  }
  injectCosmetics();

  // ========================================================================
  // 2. YOUTUBE MUSIC DEEP AD-PAYLOAD SCRUBBER
  // ========================================================================
  function purgeAdNode(obj, seen) {
    if (!obj || typeof obj !== 'object') return false;
    if (seen.has(obj)) return false;
    seen.add(obj);

    let scrubbed = false;
    if (Array.isArray(obj)) {
      for (let i = obj.length - 1; i >= 0; i--) {
        const item = obj[i];
        if (item && typeof item === 'object' && (
          item.adSlotRenderer ||
          item.promotedSparklesWebRenderer ||
          item.bannerPromoRenderer ||
          item.statementBannerRenderer ||
          item.mealbarPromoRenderer ||
          item.upsellDialogRenderer
        )) {
          obj.splice(i, 1);
          scrubbed = true;
          continue;
        }
        if (purgeAdNode(item, seen)) scrubbed = true;
      }
      return scrubbed;
    }

    const adKeys = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams', 'adBreakService'];
    for (const k of adKeys) {
      if (Object.prototype.hasOwnProperty.call(obj, k) && obj[k] !== undefined) {
        delete obj[k];
        scrubbed = true;
      }
    }

    if (obj.playbackTracking && typeof obj.playbackTracking === 'object') {
      if (obj.playbackTracking.ptrackingUrl) {
        delete obj.playbackTracking.ptrackingUrl;
        scrubbed = true;
      }
      if (obj.playbackTracking.qoeUrl) {
        delete obj.playbackTracking.qoeUrl;
        scrubbed = true;
      }
    }

    if (Array.isArray(obj.engagementPanels)) {
      const origLen = obj.engagementPanels.length;
      obj.engagementPanels = obj.engagementPanels.filter((p) => {
        const id = String(p?.panelIdentifier || '').toLowerCase();
        return !id.includes('ads') && !id.includes('ad_break') && !id.includes('sponsor');
      });
      if (obj.engagementPanels.length !== origLen) scrubbed = true;
    }

    for (const key of Object.keys(obj)) {
      if (key === 'formats' || key === 'adaptiveFormats' || key === 'captions' || key === 'storyboards') {
        continue;
      }
      const val = obj[key];
      if (val && typeof val === 'object') {
        if (purgeAdNode(val, seen)) scrubbed = true;
      }
    }
    return scrubbed;
  }

  function purgeAdMetadata(data, origin) {
    if (!data || typeof data !== 'object') return data;
    try {
      const scrubbed = purgeAdNode(data, new WeakSet());
      if (scrubbed) {
        notifyBlocked('YouTube in-flight ad payload sanitized (' + origin + ')');
      }
    } catch (_) {}
    return data;
  }

  function sanitizeAdTextPayload(rawText, origin) {
    if (typeof rawText !== 'string' || !rawText) return rawText;
    if (
      !rawText.includes('adPlacements') &&
      !rawText.includes('playerAds') &&
      !rawText.includes('adSlots') &&
      !rawText.includes('adBreakHeartbeatParams')
    ) {
      return rawText;
    }

    try {
      const parsed = JSON.parse(rawText);
      purgeAdMetadata(parsed, origin);
      return JSON.stringify(parsed);
    } catch (_) {
      // Handle newline-delimited or chunked JSON responses (e.g., /youtubei/v1/get_watch)
      const lines = rawText.split('\n');
      let changed = false;
      const out = lines.map((line) => {
        const trimmed = line.trim();
        if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
          try {
            const chunk = JSON.parse(trimmed);
            if (purgeAdNode(chunk, new WeakSet())) {
              changed = true;
              return JSON.stringify(chunk);
            }
          } catch (_) {}
        }
        return line;
      });
      if (changed) {
        notifyBlocked('YouTube stream JSON sanitized (' + origin + ')');
        return out.join('\n');
      }
      return rawText
        .replace(/"adPlacements"/g, '"no_ads_p"')
        .replace(/"playerAds"/g, '"no_ads_a"')
        .replace(/"adSlots"/g, '"no_ads_s"');
    }
  }

  if (isYouTube) {
    let _ytInitialPlayerResponse = undefined;
    try {
      Object.defineProperty(window, 'ytInitialPlayerResponse', {
        get: () => _ytInitialPlayerResponse,
        set: (val) => {
          _ytInitialPlayerResponse = purgeAdMetadata(val, 'ytInitialPlayerResponse');
        },
        configurable: true,
        enumerable: true
      });
    } catch (_) {}

    let _ytplayer = window.ytplayer;
    try {
      Object.defineProperty(window, 'ytplayer', {
        get: () => _ytplayer,
        set: (val) => {
          if (val && typeof val === 'object' && val.config && val.config.args) {
            if (val.config.args.raw_player_response) {
              val.config.args.raw_player_response = purgeAdMetadata(
                val.config.args.raw_player_response,
                'ytplayer.raw_player_response'
              );
            }
            if (typeof val.config.args.player_response === 'string') {
              val.config.args.player_response = sanitizeAdTextPayload(
                val.config.args.player_response,
                'ytplayer.player_response'
              );
            }
          }
          _ytplayer = val;
        },
        configurable: true,
        enumerable: true
      });
    } catch (_) {}

    // Sanitize JSON.parse whenever YouTube parses player/ad config strings
    try {
      const origJsonParse = JSON.parse;
      JSON.parse = function(text, reviver) {
        const result = origJsonParse.apply(this, arguments);
        if (
          typeof text === 'string' &&
          (text.includes('"adPlacements"') ||
           text.includes('"playerAds"') ||
           text.includes('"adSlots"') ||
           text.includes('"adBreakHeartbeatParams"'))
        ) {
          purgeAdMetadata(result, 'JSON.parse');
        }
        return result;
      };
    } catch (_) {}
  }

  // ========================================================================
  // 3. FETCH, RESPONSE & XHR PROACTIVE TRAFFIC PROXIES
  // ========================================================================
  const isYtPlayerPayloadUrl = (u) =>
    isYouTube && (
      u.includes('/youtubei/v1/player') ||
      u.includes('/youtubei/v1/get_watch') ||
      u.includes('/youtubei/v1/next') ||
      u.includes('/youtubei/v1/browse') ||
      u.includes('/youtubei/v1/reel/reel_watch_sequence')
    );

  const isYtBlockedEndpointUrl = (u) =>
    isYouTube && (
      u.includes('/youtubei/v1/player/ad_break') ||
      u.includes('/get_midroll_info') ||
      u.includes('/youtubei/v1/log_event') ||
      u.includes('/api/stats/ads') ||
      u.includes('/pagead/') ||
      u.includes('/ptracking') ||
      u.includes('/pcs/activeview')
    );

  const isSpotifyAdUrl = (u) =>
    isSpotify && (
      u.includes('/ad-logic/') ||
      u.includes('/ads/v1/') ||
      u.includes('/ads/') ||
      u.includes('/commercial-') ||
      u.includes('/melody/v1/check_preroll') ||
      u.includes('/audio-stream-ad/') ||
      u.includes('/gabo-receiver-service/')
    );

  const rawFetch = window.fetch;
  window.fetch = async function(...args) {
    const input = args[0];
    const url = typeof input === 'string' ? input : (input && input.url ? input.url : '');

    if (typeof url === 'string') {
      const lowerUrl = url.toLowerCase();
      let reqHost = '';
      try { reqHost = new URL(url, window.location.href).hostname; } catch (_) {}
      if (isBypassUrl(reqHost, lowerUrl)) {
        return rawFetch.apply(this, args);
      }

      if (isYtBlockedEndpointUrl(lowerUrl)) {
        notifyBlocked('YouTube ad endpoint blocked in fetch');
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      if (isSpotifyAdUrl(lowerUrl)) {
        notifyBlocked('Spotify ad schedule query intercepted');
        return new Response(JSON.stringify({
          ads: [],
          ad_breaks: [],
          breaks: [],
          intervals: [],
          targeting: {},
          status: 'ok'
        }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      if (isYtPlayerPayloadUrl(lowerUrl)) {
        const res = await rawFetch.apply(this, args);
        try {
          const clone = res.clone();
          const rawText = await clone.text();
          const sanitizedText = sanitizeAdTextPayload(rawText, 'fetch:player');
          if (sanitizedText === rawText) {
            return res;
          }
          const cleanHeaders = new Headers(res.headers);
          cleanHeaders.delete('content-length');
          cleanHeaders.delete('content-encoding');
          return new Response(sanitizedText, {
            status: res.status,
            statusText: res.statusText,
            headers: cleanHeaders
          });
        } catch (_) {
          return res;
        }
      }
    }

    return rawFetch.apply(this, args);
  };

  try {
    const rawRespJson = Response.prototype.json;
    Response.prototype.json = async function() {
      const data = await rawRespJson.apply(this, arguments);
      if (isYouTube && data && typeof data === 'object' && isYtPlayerPayloadUrl((this.url || '').toLowerCase())) {
        purgeAdMetadata(data, 'Response.json');
      }
      return data;
    };

    const rawRespText = Response.prototype.text;
    Response.prototype.text = async function() {
      const text = await rawRespText.apply(this, arguments);
      if (isYouTube && typeof text === 'string' && isYtPlayerPayloadUrl((this.url || '').toLowerCase())) {
        return sanitizeAdTextPayload(text, 'Response.text');
      }
      return text;
    };
  } catch (_) {}

  const rawXhrOpen = XMLHttpRequest.prototype.open;
  const rawXhrSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function(method, url) {
    this._requestUrl = typeof url === 'string' ? url : '';
    return rawXhrOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function() {
    const lowerUrl = (this._requestUrl || '').toLowerCase();
    if (isYtBlockedEndpointUrl(lowerUrl)) {
      notifyBlocked('YouTube ad XHR endpoint blocked');
      try {
        Object.defineProperty(this, 'readyState', { get: () => 4, configurable: true });
        Object.defineProperty(this, 'status', { get: () => 200, configurable: true });
        Object.defineProperty(this, 'responseText', { get: () => '{}', configurable: true });
        Object.defineProperty(this, 'response', { get: () => '{}', configurable: true });
        setTimeout(() => {
          try { this.dispatchEvent(new Event('readystatechange')); this.dispatchEvent(new Event('load')); } catch (_) {}
        }, 0);
      } catch (_) {}
      return;
    }

    if (isYtPlayerPayloadUrl(lowerUrl)) {
      this.addEventListener('readystatechange', () => {
        if (this.readyState === 4 && this.status === 200) {
          try {
            const sanitizedText = sanitizeAdTextPayload(this.responseText, 'xhr:player');
            if (sanitizedText !== this.responseText) {
              Object.defineProperty(this, 'responseText', { get: () => sanitizedText, configurable: true });
              Object.defineProperty(this, 'response', { get: () => sanitizedText, configurable: true });
            }
          } catch (_) {}
        }
      });
    }
    return rawXhrSend.apply(this, arguments);
  };

  // ========================================================================
  // 4. HTMLMediaElement ZERO-LEAK AD ACCELERATOR GUARD
  // ========================================================================
  const rawPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function() {
    try {
      if (isYouTube) {
        const adContainer = document.querySelector('.ad-showing, .ad-interrupting, .html5-video-player.ad-showing');
        const isAdSrc = this.src && (this.src.includes('&adformat=') || this.src.includes('&oad='));
        if (adContainer || isAdSrc) {
          this.muted = true;
          this.playbackRate = 16.0;
          if (isFinite(this.duration) && this.duration > 0) {
            this.currentTime = this.duration + 0.2;
          }
          notifyBlocked('Accelerated ad media element');
        }
      } else if (isSpotify) {
        const isSpotifyAd = document.querySelector('[data-testid="track-info-advertiser"], [aria-label="Advertisement"]') ||
                            (document.querySelector('[data-testid="now-playing-widget"]')?.textContent?.includes('Advertisement'));
        if (isSpotifyAd) {
          this.muted = true;
          this.playbackRate = 16.0;
          if (isFinite(this.duration) && this.duration > 0) {
            this.currentTime = this.duration || 9999;
          }
          notifyBlocked('Muted Spotify ad audio');
        }
      }
    } catch (_) {}
    return rawPlay.apply(this, arguments);
  };

  // ========================================================================
  // 5. DOM MUTATION SCANNER & INSTANT SKIP WATCHDOG
  // ========================================================================
  let lastYtSkip = 0;
  let lastSpotifySkip = 0;

  function runFastScan() {
    if (isYouTube) {
      const skipBtns = document.querySelectorAll(
        '.ytp-ad-skip-button, .ytp-ad-skip-button-modern, .videoAdUiSkipButton, button.ytp-ad-skip-button-modern, .ytp-skip-ad-button, [id^="skip-button"] button'
      );
      skipBtns.forEach((btn) => {
        try {
          btn.click();
          notifyBlocked('YouTube skip button triggered');
        } catch (_) {}
      });

      const adPlayer = document.querySelector('.ad-showing, .ad-interrupting, .html5-video-player.ad-showing');
      const video = document.querySelector('video');
      if (adPlayer && video) {
        video.muted = true;
        video.playbackRate = 16.0;
        if (isFinite(video.duration) && video.duration > 0) {
          video.currentTime = video.duration + 0.5;
        }
        const now = Date.now();
        if (now - lastYtSkip > 600) {
          lastYtSkip = now;
          notifyBlocked('YouTube video ad fast-forwarded');
        }
      }

      const dismissBtns = document.querySelectorAll(
        'ytmusic-upsell-dialog-renderer #dismiss-button, #mealbar-promo-renderer #dismiss-button, ytmusic-mealbar-promo-renderer #dismiss-button, ytmusic-popup-container #dismiss-button'
      );
      dismissBtns.forEach((btn) => {
        try {
          btn.click();
          notifyBlocked('YouTube promo dismissed');
        } catch (_) {}
      });
    }

    if (isSpotify) {
      try {
        const upgradeModals = document.querySelectorAll(
          '[data-testid="upgrade-modal"], [data-testid="dialog-container"], .GenericModal'
        );
        upgradeModals.forEach((modal) => {
          if (
            modal.matches?.('[data-testid="upgrade-modal"]') ||
            modal.querySelector?.('[data-testid="upgrade-button"]')
          ) {
            const closeBtn = modal.querySelector('button[aria-label="Close"], button[data-testid="dialog-close-button"], [data-testid="modal-close-button"]');
            if (closeBtn) {
              try {
                closeBtn.click();
                notifyBlocked('Spotify promo closed');
              } catch (_) {}
            }
          }
        });
      } catch (_) {}

      try {
        const nowPlayingWidget = document.querySelector('[data-testid="now-playing-widget"]');
        const adIndicator = document.querySelector('[data-testid="track-info-advertiser"], [aria-label="Advertisement"]');
        const isAdTrack = adIndicator || (nowPlayingWidget && nowPlayingWidget.textContent?.includes('Advertisement'));

        if (isAdTrack) {
          document.querySelectorAll('audio').forEach((a) => {
            a.muted = true;
            a.playbackRate = 16.0;
            if (isFinite(a.duration) && a.duration > 0) {
              a.currentTime = a.duration || 9999;
            }
          });

          const nextBtn = document.querySelector('[data-testid="control-button-skip-forward"]');
          if (nextBtn) {
            const now = Date.now();
            if (now - lastSpotifySkip > 1000) {
              lastSpotifySkip = now;
              try {
                nextBtn.click();
                notifyBlocked('Spotify ad skipped forward');
              } catch (_) {}
            }
          }
        }
      } catch (_) {}
    }
  }

  let scanScheduled = false;
  let lastScanTime = 0;
  function scheduleScan(immediate = false) {
    if (document.hidden || window.__BRAVE_TAB_SUSPENDED__) return;
    if (immediate) {
      runFastScan();
      lastScanTime = Date.now();
      return;
    }
    if (scanScheduled) return;
    const now = Date.now();
    const delay = Math.max(0, 650 - (now - lastScanTime));
    scanScheduled = true;
    setTimeout(() => {
      scanScheduled = false;
      if (document.hidden || window.__BRAVE_TAB_SUSPENDED__) return;
      lastScanTime = Date.now();
      runFastScan();
    }, delay);
  }

  // Watch DOM additions AND direct player class transitions to .ad-showing/.ad-interrupting immediately
  let playerClassObserverAttached = false;
  const observer = new MutationObserver(() => {
    if (isYouTube && !playerClassObserverAttached) {
      const playerRoot = document.querySelector('.html5-video-player');
      if (playerRoot) {
        playerClassObserverAttached = true;
        new MutationObserver(() => {
          if (playerRoot.classList.contains('ad-showing') || playerRoot.classList.contains('ad-interrupting')) {
            scheduleScan(true);
          }
        }).observe(playerRoot, { attributes: true, attributeFilter: ['class'] });
      }
    }
    scheduleScan(Boolean(isYouTube && document.querySelector('.ad-showing, .ad-interrupting')));
  });

  if (document.documentElement) {
    observer.observe(document.documentElement, { childList: true, subtree: true });
  } else {
    document.addEventListener('DOMContentLoaded', () => {
      if (document.documentElement) {
        observer.observe(document.documentElement, { childList: true, subtree: true });
      }
    });
  }

  setInterval(() => scheduleScan(false), 3000);
  console.log('[Brave Shields] Engine active in main world:', window.__BRAVE_SHIELDS_ENGINE__, 'on', hostname);
}

// Bootstrap synchronously into page Main World (worldId 0) BEFORE page scripts execute
try {
  if (typeof window !== 'undefined' && window.top === window.self) {
    const _host = (window.location && window.location.hostname || '').toLowerCase();
    const _href = (window.location && window.location.href || '').toLowerCase();

    if (!isShieldBypassUrl(_host, _href) && (_host.endsWith('youtube.com') || _host.endsWith('spotify.com'))) {
      let webFrameModule = null;
      let ipcModule = null;
      try {
        const electron = require('electron');
        webFrameModule = electron.webFrame;
        ipcModule = electron.ipcRenderer;
      } catch (_) {}

      let nativePayload = { cssText: '', injectedScript: '', native: false };
      if (ipcModule && typeof ipcModule.sendSync === 'function') {
        try {
          const resp = ipcModule.sendSync('shields-get-page-payload', window.location.href);
          if (resp && typeof resp === 'object') {
            nativePayload = resp;
          }
        } catch (_) {}
      }

      if (webFrameModule && typeof webFrameModule.executeJavaScript === 'function') {
        if (nativePayload.injectedScript) {
          webFrameModule.executeJavaScript(
            `(function(){try{${nativePayload.injectedScript}\n}catch(e){}})()`,
            false
          ).catch(() => {});
        }
        const safePayloadJson = JSON.stringify({
          cssText: nativePayload.cssText || '',
          native: Boolean(nativePayload.native),
        });
        webFrameModule.executeJavaScript(
          `(function(){try{(${runShields.toString()})(${safePayloadJson});}catch(e){console.warn('[Brave Shields] Init error:',e&&e.message);}})()`,
          false
        ).catch(() => {});
      } else {
        runShields(nativePayload);
      }
    }
  }
} catch (err) {
  try {
    if (typeof window !== 'undefined' && window.top === window.self) runShields({});
  } catch (e) {
    console.warn('[Brave Shields Preload] Error initializing:', e.message);
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { isShieldBypassUrl, hostMatchesRoot };
}
