const fs = require('fs');
const path = require('path');
const os = require('os');
const braveShieldsRules = require('./BraveShieldsRules');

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
    this.blockedHostPathRules = [];
    for (const rule of this.blockedDomains) {
      const slashIdx = rule.indexOf('/');
      if (slashIdx !== -1) {
        this.blockedHostPathRules.push({
          host: rule.slice(0, slashIdx).toLowerCase(),
          pathPrefix: rule.slice(slashIdx).toLowerCase()
        });
      } else {
        this.blockedHosts.add(rule.toLowerCase());
      }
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
              const matches = str.match(/[a-z0-9.-]+\.(doubleclick\.net|googlesyndication\.com|googleadservices\.com|moatads\.com|quantserve\.com)/gi);
              if (matches) {
                for (const m of matches) {
                  const clean = m.toLowerCase();
                  if (/^[a-z0-9.-]+$/.test(clean)) {
                    this.blockedDomains.add(clean);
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

  parseHttpUrl(targetUrl) {
    if (!targetUrl || typeof targetUrl !== 'string') return null;
    try {
      const parsed = new URL(targetUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
      return parsed;
    } catch (_) {
      return null;
    }
  }

  hostMatches(host, root) {
    return host === root || host.endsWith(`.${root}`);
  }

  isGoogleAuthUrl(targetUrl) {
    const parsed = this.parseHttpUrl(targetUrl);
    if (!parsed) return false;
    const host = parsed.hostname.toLowerCase();
    return (
      /^accounts\.google\.[a-z.]{2,6}$/.test(host) ||
      host === 'accounts.youtube.com' ||
      /^myaccount\.google\.[a-z.]{2,6}$/.test(host) ||
      host === 'consent.google.com' ||
      host === 'gds.google.com'
    );
  }

  isSpotifyInfraHost(host) {
    return (
      this.hostMatches(host, 'spotify.com') ||
      this.hostMatches(host, 'spotifycdn.com') ||
      this.hostMatches(host, 'scdn.co') ||
      this.hostMatches(host, 'pscdn.co') ||
      host.startsWith('audio-ak-spotify')
    );
  }

  // Strictly match hostname (and host-scoped paths) so third-party trackers cannot bypass via /signin, /verify, or /oauth query strings.
  isAuthUrl(targetUrl) {
    const parsed = this.parseHttpUrl(targetUrl);
    if (!parsed) return false;
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname.toLowerCase();

    if (this.isGoogleAuthUrl(targetUrl)) return true;

    const exactAuthHosts = [
      'apis.google.com',
      'oauth2.googleapis.com',
      'identitytoolkit.googleapis.com',
      'securetoken.googleapis.com',
      'play.google.com',
      'clients2.google.com',
      'clients4.google.com',
      'clients6.google.com',
      'challenges.cloudflare.com',
      'appleid.apple.com',
      'login.live.com',
      'accounts.spotify.com',
      'challenge.spotify.com'
    ];
    if (exactAuthHosts.includes(host)) return true;

    const suffixAuthHosts = [
      'gstatic.com',
      'recaptcha.net',
      'hcaptcha.com',
      'arkoselabs.com',
      'funcaptcha.com',
      'geetest.com'
    ];
    if (suffixAuthHosts.some((root) => this.hostMatches(host, root))) return true;

    if (/^(?:www\.)?google\.[a-z.]{2,6}$/.test(host) && pathname.startsWith('/recaptcha')) {
      return true;
    }

    if (this.hostMatches(host, 'cloudflare.com') &&
        (pathname.startsWith('/cdn-cgi/challenge') || pathname.includes('/turnstile'))) {
      return true;
    }

    if ((host === 'facebook.com' || host === 'www.facebook.com' || host === 'm.facebook.com') &&
        (pathname.startsWith('/login') || /^\/(?:v[\d.]+\/)?dialog\/oauth/.test(pathname))) {
      return true;
    }

    if ((host === 'open.spotify.com' || host === 'www.spotify.com' || host === 'spotify.com') &&
        (pathname.startsWith('/login') ||
         pathname.startsWith('/signup') ||
         pathname.startsWith('/authorize') ||
         pathname.startsWith('/oauth') ||
         pathname.startsWith('/challenge') ||
         /^\/intl-[a-z-]+\/(?:login|signup|authorize)/.test(pathname))) {
      return true;
    }

    if ((host === 'music.youtube.com' || host === 'www.youtube.com' || host === 'youtube.com') &&
        (pathname.startsWith('/signin') || pathname.startsWith('/servicelogin'))) {
      return true;
    }

    return false;
  }

  // O(1) label-suffix check against blockedHosts + host-scoped path rules
  isUrlBlocked(targetUrl) {
    const parsed = this.parseHttpUrl(targetUrl);
    if (!parsed) return false;
    if (this.isAuthUrl(targetUrl)) return false;

    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname.toLowerCase();

    // Preserve Spotify first-party/CDN infrastructure cleanly by hostname (never via query string substrings)
    if (this.isSpotifyInfraHost(host)) {
      return false;
    }

    if (this.hostMatches(host, 'youtube.com') &&
        (pathname.startsWith('/pagead/') ||
         pathname.startsWith('/api/stats/ads') ||
         pathname.startsWith('/ptracking') ||
         pathname.startsWith('/youtubei/v1/log_event'))) {
      return true;
    }

    if (host.endsWith('.googlevideo.com') &&
        pathname.startsWith('/videoplayback') &&
        (parsed.searchParams.has('adformat') || parsed.searchParams.has('oad'))) {
      return true;
    }

    if (this.blockedHosts.has(host)) return true;
    let idx = host.indexOf('.');
    while (idx !== -1) {
      const parent = host.slice(idx + 1);
      if (this.blockedHosts.has(parent)) return true;
      idx = host.indexOf('.', idx + 1);
    }

    for (const rule of this.blockedHostPathRules) {
      if (this.hostMatches(host, rule.host) && pathname.startsWith(rule.pathPrefix)) {
        return true;
      }
    }

    return false;
  }
}

module.exports = new BraveShieldsRules();
