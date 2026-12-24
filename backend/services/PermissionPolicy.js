const braveShieldsRules = require('./BraveShieldsRules');

const ALWAYS_DENIED_PERMISSIONS = new Set([
  'display-capture',
  'midi',
  'midiSysex',
  'idle-detection',
  'window-management',
  'serial',
  'usb',
  'hid',
  'bluetooth',
  'openExternal'
]);

const STREAMING_HOST_ROOTS = ['youtube.com', 'spotify.com', 'scdn.co', 'spotifycdn.com'];
const PLAYER_PAGE_HOSTS = new Set(['open.spotify.com', 'music.youtube.com', 'accounts.spotify.com']);

function parseHttpsOriginOrUrl(originOrUrl) {
  if (!originOrUrl || typeof originOrUrl !== 'string') return null;
  try {
    const parsed = new URL(originOrUrl);
    if (parsed.protocol !== 'https:') return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

function isTrustedStreamingOrigin(originOrUrl) {
  const parsed = parseHttpsOriginOrUrl(originOrUrl);
  if (!parsed) return false;
  const host = parsed.hostname.toLowerCase();
  return STREAMING_HOST_ROOTS.some((root) => braveShieldsRules.hostMatches(host, root));
}

function isTrustedBrowserOrigin(originOrUrl) {
  return isTrustedStreamingOrigin(originOrUrl) || braveShieldsRules.isAuthUrl(originOrUrl);
}

function getPermissionOriginLabel(originOrUrl) {
  const parsed = parseHttpsOriginOrUrl(originOrUrl);
  return parsed ? parsed.hostname : 'unknown origin';
}

// Synchronous permission check: NEVER grants 'ask' silently and NEVER grants untrusted origins.
function checkPermission(permission, requestingOrigin, settings = {}) {
  const p = String(permission || '');
  if (ALWAYS_DENIED_PERMISSIONS.has(p)) return false;

  const trustedStreaming = isTrustedStreamingOrigin(requestingOrigin);
  const trustedBrowser = isTrustedBrowserOrigin(requestingOrigin);
  if (!trustedBrowser) return false;

  if (p === 'mediaKeySystem') return trustedStreaming && settings.encryptedMedia !== false;
  if (p === 'fullscreen') return trustedStreaming && settings.fullscreenEnabled !== false;
  if (p === 'clipboard-read' || p === 'clipboard-sanitized-write') return trustedStreaming && settings.clipboard !== false;
  if (p === 'pointerLock' || p === 'speaker-selection') return trustedStreaming;
  if (p === 'storage-access' || p === 'top-level-storage-access') return trustedBrowser;

  if (p === 'camera' || p === 'videoCapture') return trustedStreaming && settings.camera === 'allow';
  if (p === 'microphone' || p === 'audioCapture') return trustedStreaming && settings.microphone === 'allow';
  if (p === 'geolocation') return trustedStreaming && settings.location === 'allow';
  if (p === 'notifications') return trustedStreaming && settings.notifications === 'allow';
  if (p === 'media') {
    return trustedStreaming && settings.microphone === 'allow' && settings.camera === 'allow';
  }

  return false;
}

// Asynchronous permission request decision: returns 'allow', 'deny', or 'ask' (never treats 'ask' as allow).
function evaluatePermissionRequest(permission, requestingOrigin, settings = {}, details = {}) {
  const p = String(permission || '');
  const host = getPermissionOriginLabel(requestingOrigin);
  if (ALWAYS_DENIED_PERMISSIONS.has(p)) {
    return { decision: 'deny', host, promptKey: p };
  }

  const trustedStreaming = isTrustedStreamingOrigin(requestingOrigin);
  const trustedBrowser = isTrustedBrowserOrigin(requestingOrigin);

  if (p === 'storage-access' || p === 'top-level-storage-access') {
    return { decision: trustedBrowser ? 'allow' : 'deny', host, promptKey: p };
  }

  if (!trustedStreaming) {
    return { decision: 'deny', host, promptKey: p };
  }

  if (p === 'mediaKeySystem') {
    return { decision: settings.encryptedMedia !== false ? 'allow' : 'deny', host, promptKey: p };
  }
  if (p === 'fullscreen') {
    return { decision: settings.fullscreenEnabled !== false ? 'allow' : 'deny', host, promptKey: p };
  }
  if (p === 'clipboard-read' || p === 'clipboard-sanitized-write') {
    return { decision: settings.clipboard !== false ? 'allow' : 'deny', host, promptKey: p };
  }
  if (p === 'pointerLock' || p === 'speaker-selection') {
    return { decision: 'allow', host, promptKey: p };
  }

  const triState = (value, promptKey, label) => {
    if (value === 'allow') return { decision: 'allow', host, promptKey, label };
    if (value === 'block') return { decision: 'deny', host, promptKey, label };
    return { decision: 'ask', host, promptKey, label };
  };

  if (p === 'camera' || p === 'videoCapture') return triState(settings.camera || 'ask', 'camera', 'Camera');
  if (p === 'microphone' || p === 'audioCapture') return triState(settings.microphone || 'ask', 'microphone', 'Microphone');
  if (p === 'geolocation') return triState(settings.location || 'ask', 'geolocation', 'Location');
  if (p === 'notifications') return triState(settings.notifications || 'ask', 'notifications', 'Notifications');

  if (p === 'media') {
    const mediaTypes = Array.isArray(details?.mediaTypes) ? details.mediaTypes : [];
    const wantsAudio = mediaTypes.length === 0 || mediaTypes.includes('audio');
    const wantsVideo = mediaTypes.length === 0 || mediaTypes.includes('video');
    const mic = settings.microphone || 'ask';
    const cam = settings.camera || 'ask';

    if ((wantsAudio && mic === 'block') || (wantsVideo && cam === 'block')) {
      return { decision: 'deny', host, promptKey: 'media', label: 'Camera / Microphone' };
    }
    if ((wantsAudio && mic !== 'allow') || (wantsVideo && cam !== 'allow')) {
      const needsBoth = wantsAudio && wantsVideo && mic !== 'allow' && cam !== 'allow';
      const promptKey = needsBoth ? 'media-av' : ((wantsVideo && cam !== 'allow') ? 'camera' : 'microphone');
      const label = needsBoth ? 'Camera & Microphone' : ((wantsVideo && cam !== 'allow') ? 'Camera' : 'Microphone');
      return { decision: 'ask', host, promptKey, label };
    }
    return { decision: 'allow', host, promptKey: 'media', label: 'Camera & Microphone' };
  }

  return { decision: 'deny', host, promptKey: p };
}

function isSafeExternalUrl(rawUrl, { allowMailto = false } = {}) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return true;
    if (allowMailto && parsed.protocol === 'mailto:') {
      return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(parsed.pathname || '');
    }
    return false;
  } catch (_) {
    return false;
  }
}

function classifyWindowOpenUrl(rawUrl, browserSettings = {}) {
  if (!rawUrl || typeof rawUrl !== 'string') return 'deny';
  const lower = rawUrl.toLowerCase();

  if (
    lower.startsWith('spotify:') ||
    lower.includes('support.spotify.com') ||
    lower.includes('fallback=getapp') ||
    lower.includes('app_open_trigger') ||
    lower.includes('spotify.com/redirect') ||
    lower.includes('spotify.com/download') ||
    lower.includes('spclient.wg.spotify.com')
  ) {
    return 'deny';
  }

  if (!lower.includes('/logout') && braveShieldsRules.isGoogleAuthUrl(rawUrl)) {
    return 'google-handoff';
  }

  if (braveShieldsRules.isAuthUrl(rawUrl)) {
    return 'auth-popup';
  }

  if (!browserSettings.popups) {
    return 'deny';
  }

  const parsed = braveShieldsRules.parseHttpUrl(rawUrl);
  if (!parsed) return 'deny';

  if (PLAYER_PAGE_HOSTS.has(parsed.hostname.toLowerCase())) {
    return 'in-tab';
  }

  return 'external-browser';
}

module.exports = {
  ALWAYS_DENIED_PERMISSIONS,
  isTrustedStreamingOrigin,
  isTrustedBrowserOrigin,
  getPermissionOriginLabel,
  checkPermission,
  evaluatePermissionRequest,
  isSafeExternalUrl,
  classifyWindowOpenUrl
};
