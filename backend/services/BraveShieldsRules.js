const fs = require('fs');
const path = require('path');
const https = require('https');
const os = require('os');

// Official Brave Shields Adblock Engine & Rule Sourcing
class BraveShieldsRules {
  constructor() {
    this.blockedDomains = new Set([
      // Google & YouTube Ad Networks
      'doubleclick.net',
      'googleadservices.com',
      'googlesyndication.com',
      'adservice.google.com',
      'pubads.g.doubleclick.net',
      'securepubads.g.doubleclick.net',
      'adclick.g.doubleclick.net',
      'stats.g.doubleclick.net',
      'googleads.g.doubleclick.net',
      'pagead2.googlesyndication.com',
      'ad.doubleclick.net',
      'static.doubleclick.net',

      // YouTube Video Ad & Telemetry Endpoints
      'youtube.com/pagead',
      'youtube.com/api/stats/ads',
      'youtube.com/api/stats/qoe',
      'youtube.com/ptracking',
      'youtube.com/youtubei/v1/log_event',
      'youtube.com/pagead/parallel_ad_playback',
      'youtube.com/get_midroll_info',
      'youtube.com/youtubei/v1/player/ad_break',

      // Cross-platform Ad & Tracker Exchanges (Brave / EasyList standard)
      'scorecardresearch.com',
      'quantserve.com',
      'moatads.com',
      'pubmatic.com',
      'adnxs.com',
      'rubiconproject.com',
      'criteo.com',
      'advertising.com',
      'casalemedia.com',
      'openx.net',
      'smartadserver.com',
      'taboola.com',
      'outbrain.com',
      'amazon-adsystem.com'
    ]);

    this.blockedHosts = new Set();
    this.blockedPathSnippets = [];
    for (const rule of this.blockedDomains) {
      if (rule.includes('/')) this.blockedPathSnippets.push(rule);
      else this.blockedHosts.add(rule);
    }

    this.initLocalBraveEngine();
  }

  // Parse strings from local Brave Browser's compiled engine0.dat if present (async off hot startup path)
  initLocalBraveEngine() {
    setImmediate(() => {
      const home = os.homedir();
      const candidatePaths = [
        path.join(home, 'snap', 'brave', 'current', '.config', 'BraveSoftware', 'Brave-Browser', 'Default', 'adblock_cache', 'engine0.dat'),
        path.join(home, '.config', 'BraveSoftware', 'Brave-Browser', 'Default', 'adblock_cache', 'engine0.dat'),
        path.join(home, 'snap', 'brave', 'common', '.config', 'BraveSoftware', 'Brave-Browser', 'Default', 'adblock_cache', 'engine0.dat'),
        path.join(home, '.var', 'app', 'com.brave.Browser', 'config', 'BraveSoftware', 'Brave-Browser', 'Default', 'adblock_cache', 'engine0.dat')
      ];

      for (const enginePath of candidatePaths) {
        if (fs.existsSync(enginePath)) {
          fs.readFile(enginePath, (err, buffer) => {
            if (err || !buffer) return;
            try {
              const str = buffer.toString('utf8', 0, Math.min(buffer.length, 1024 * 1024));
              const matches = str.match(/[a-z0-9.-]+\.(doubleclick\.net|googlesyndication\.com|googleadservices\.com|moatads\.com|quantserve\.com|spotify\.com\/ad)/gi);
              if (matches) {
                for (const m of matches) {
                  const clean = m.toLowerCase();
                  this.blockedDomains.add(clean);
                  if (clean.includes('/')) {
                    if (!this.blockedPathSnippets.includes(clean)) this.blockedPathSnippets.push(clean);
                  } else {
                    this.blockedHosts.add(clean);
                  }
                }
              }
            } catch (_) {}
          });
          break;
        }
      }
    });
  }

  isAuthUrl(targetUrl) {
    if (!targetUrl || typeof targetUrl !== 'string') return false;
    const lower = targetUrl.toLowerCase();
    return lower.includes('accounts.google.') ||
           lower.includes('accounts.youtube.') ||
           lower.includes('myaccount.google.') ||
           lower.includes('apis.google.') ||
           lower.includes('oauth2.googleapis.') ||
           lower.includes('identitytoolkit.googleapis.') ||
           lower.includes('securetoken.googleapis.') ||
           lower.includes('play.google.com') ||
           lower.includes('clients6.google.com') ||
           lower.includes('gstatic.com') ||
           lower.includes('google.com/recaptcha') ||
           lower.includes('recaptcha.net') ||
           lower.includes('hcaptcha.com') ||
           lower.includes('arkoselabs.com') ||
           lower.includes('funcaptcha.com') ||
           lower.includes('geetest.com') ||
           lower.includes('challenges.cloudflare.') ||
           (lower.includes('cloudflare.com') && (lower.includes('turnstile') || lower.includes('cdn-cgi'))) ||
           lower.includes('consent.google.com') ||
           lower.includes('/servicelogin') ||
           lower.includes('/signin') ||
           lower.includes('/v3/signin') ||
           lower.includes('/identifier') ||
           lower.includes('/challenge') ||
           lower.includes('/captcha') ||
           lower.includes('/verify') ||
           lower.includes('/turnstile') ||
           lower.includes('/oauth') ||
           lower.includes('appleid.apple.com') ||
           lower.includes('facebook.com') ||
           lower.includes('accounts.spotify.') ||
           lower.includes('challenge.spotify.') ||
           (lower.includes('spotify.com') && (lower.includes('/login') || lower.includes('/signup') || lower.includes('/authorize')));
  }

  // O(1) label-suffix check against blockedHosts + small path snippet scan
  isUrlBlocked(targetUrl) {
    if (!targetUrl || typeof targetUrl !== 'string') return false;
    if (this.isAuthUrl(targetUrl)) return false;

    const lower = targetUrl.toLowerCase();

    // Whitelist Spotify internal infrastructure to prevent triggering React player crash
    if (lower.includes('spotify.com') ||
        lower.includes('spclient.wg.spotify.com') ||
        lower.includes('spotifycdn.com') ||
        lower.includes('scdn.co') ||
        lower.includes('audio-ak-spotify')) {
      return false;
    }

    // Fast check for YouTube ad segments
    if (lower.includes('youtube.com/pagead/') ||
        lower.includes('youtube.com/api/stats/ads') ||
        lower.includes('youtube.com/ptracking') ||
        lower.includes('youtube.com/youtubei/v1/log_event') ||
        (lower.includes('googlevideo.com/videoplayback') && (lower.includes('&adformat=') || lower.includes('&oad=')))) {
      return true;
    }

    try {
      const parsed = new URL(targetUrl);
      const host = parsed.hostname.toLowerCase();
      if (this.blockedHosts.has(host)) return true;
      let idx = host.indexOf('.');
      while (idx !== -1) {
        const parent = host.slice(idx + 1);
        if (this.blockedHosts.has(parent)) return true;
        idx = host.indexOf('.', idx + 1);
      }
      for (const snippet of this.blockedPathSnippets) {
        if (lower.includes(snippet)) return true;
      }
    } catch (e) {}

    return false;
  }
}

module.exports = new BraveShieldsRules();
