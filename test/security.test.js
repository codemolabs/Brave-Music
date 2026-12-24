const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const ROOT_DIR = path.resolve(__dirname, '..');

test('MusikcubeService is completely disabled and never exposes ports 7905/7906', () => {
  const musikcubeService = require('../backend/services/MusikcubeService');
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'backend', 'engine', 'musikcube')), false);
  const startRes = musikcubeService.start();
  assert.equal(startRes.running, false);
  assert.equal(startRes.disabled, true);
  assert.equal(musikcubeService.isRunning(), false);
  const status = musikcubeService.getStatus();
  assert.equal(status.available, false);
  assert.equal(status.running, false);
  assert.equal(status.disabled, true);
});

test('BraveShieldsRules and AdBlockService strictly prevent /signin, /verify, /oauth bypasses', () => {
  const rules = require('../backend/services/BraveShieldsRules');
  const adblock = require('../backend/services/AdBlockService');

  const spoofedUrls = [
    'https://doubleclick.net/pixel?/signin',
    'https://googlesyndication.com/pagead/verify',
    'https://adservice.google.com/oauth/track',
    'https://evil.attacker/collect?next=https://open.spotify.com',
    'https://evil.attacker/signin',
    'https://youtube.com.evil.example/watch?v=123',
    'https://google.com/search?q=/recaptcha'
  ];

  for (const url of spoofedUrls) {
    assert.equal(rules.isAuthUrl(url), false, `Spoofed auth URL must not match: ${url}`);
    assert.equal(adblock.isAuthUrl(url), false, `AdBlockService must not whitelist: ${url}`);
  }

  assert.equal(rules.isUrlBlocked('https://doubleclick.net/pixel?/signin'), true);
  assert.equal(rules.isUrlBlocked('https://tracker.evil/ad?ref=spotify.com'), false); // non-ad host untouched
  assert.equal(rules.isUrlBlocked('https://pubads.g.doubleclick.net/gampad/ads?ref=spotify.com'), true);

  const realAuthUrls = [
    'https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fmusic.youtube.com',
    'https://accounts.spotify.com/en/login?continue=https%3A%2F%2Fopen.spotify.com',
    'https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b',
    'https://www.google.com/recaptcha/api2/anchor',
    'https://appleid.apple.com/auth/authorize',
    'https://www.facebook.com/login.php'
  ];

  for (const url of realAuthUrls) {
    assert.equal(rules.isAuthUrl(url), true, `Genuine auth/CAPTCHA URL must be permitted: ${url}`);
  }
});

test('webview-shields isShieldBypassUrl blocks spoofed paths on tracker domains', () => {
  const src = fs.readFileSync(path.join(ROOT_DIR, 'src', 'js', 'webview-shields.js'), 'utf8');
  const fnMatch = src.match(/function hostMatchesRoot[\s\S]*?\nfunction isShieldBypassUrl[\s\S]*?\n\}/);
  assert.ok(fnMatch, 'isShieldBypassUrl definition should exist');

  const sandbox = { URL };
  vm.runInNewContext(`${fnMatch[0]}\nthis.isShieldBypassUrl = isShieldBypassUrl;`, sandbox);

  assert.equal(sandbox.isShieldBypassUrl('doubleclick.net', 'https://doubleclick.net/pixel?/verify'), false);
  assert.equal(sandbox.isShieldBypassUrl('evil.example', 'https://evil.example/oauth'), false);
  assert.equal(sandbox.isShieldBypassUrl('accounts.google.com', 'https://accounts.google.com/v3/signin'), true);
  assert.equal(sandbox.isShieldBypassUrl('accounts.spotify.com', 'https://accounts.spotify.com/en/login'), true);
});

test('PermissionPolicy never treats ask as allow, enforces origin trust, and isolates external links', () => {
  const policy = require('../backend/services/PermissionPolicy');
  const secureDefaults = {
    camera: 'ask',
    microphone: 'ask',
    location: 'ask',
    notifications: 'ask',
    clipboard: true,
    fullscreenEnabled: true,
    encryptedMedia: true,
    popups: true
  };

  // Ask MUST return false on synchronous checks
  assert.equal(policy.checkPermission('camera', 'https://open.spotify.com', secureDefaults), false);
  assert.equal(policy.checkPermission('videoCapture', 'https://open.spotify.com', secureDefaults), false);
  assert.equal(policy.checkPermission('microphone', 'https://music.youtube.com', secureDefaults), false);
  assert.equal(policy.checkPermission('audioCapture', 'https://music.youtube.com', secureDefaults), false);
  assert.equal(policy.checkPermission('media', 'https://music.youtube.com', secureDefaults), false);

  // Explicit request returns 'ask' so interactive confirmation is required
  assert.equal(policy.evaluatePermissionRequest('camera', 'https://open.spotify.com', secureDefaults).decision, 'ask');
  assert.equal(policy.evaluatePermissionRequest('media', 'https://music.youtube.com', secureDefaults, { mediaTypes: ['video'] }).decision, 'ask');

  // Untrusted origin is ALWAYS denied even if setting is 'allow'
  const permissive = { ...secureDefaults, camera: 'allow', microphone: 'allow', geolocation: 'allow', encryptedMedia: true };
  assert.equal(policy.checkPermission('camera', 'https://evil.example', permissive), false);
  assert.equal(policy.evaluatePermissionRequest('camera', 'https://evil.example', permissive).decision, 'deny');
  assert.equal(policy.evaluatePermissionRequest('mediaKeySystem', 'https://evil.example', permissive).decision, 'deny');

  // Hardware/screen capture capabilities stay denied even on trusted sites
  assert.equal(policy.evaluatePermissionRequest('display-capture', 'https://music.youtube.com', permissive).decision, 'deny');
  assert.equal(policy.evaluatePermissionRequest('midi', 'https://open.spotify.com', permissive).decision, 'deny');

  // Spotify DRM / YTM fullscreen still work on trusted provider origins
  assert.equal(policy.evaluatePermissionRequest('mediaKeySystem', 'https://open.spotify.com', secureDefaults).decision, 'allow');
  assert.equal(policy.evaluatePermissionRequest('fullscreen', 'https://music.youtube.com', secureDefaults).decision, 'allow');

  // External links open outside SHARED_PARTITION and unsafe URI schemes are blocked
  assert.equal(policy.classifyWindowOpenUrl('https://evil.example/article', secureDefaults), 'external-browser');
  assert.equal(policy.classifyWindowOpenUrl('https://accounts.spotify.com/en/login', secureDefaults), 'auth-popup');
  assert.equal(policy.classifyWindowOpenUrl('https://open.spotify.com/album/123', secureDefaults), 'in-tab');
  assert.equal(policy.isSafeExternalUrl('file:///etc/passwd'), false);
  assert.equal(policy.isSafeExternalUrl('javascript:alert(1)'), false);
  assert.equal(policy.isSafeExternalUrl('https://github.com/codemolabs/Brave-Music'), true);
  assert.equal(policy.isSafeExternalUrl('mailto:cosl@codemoteams.org', { allowMailto: true }), true);
});

test('SecretVault encrypts cookies/tokens with random 0600 key and migrates legacy machine-id & plaintext files', () => {
  const { SecretVault } = require('../backend/services/SecretVault');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-vault-test-'));
  try {
    const vault = new SecretVault({ userDataPath: tmpDir, safeStorage: null });
    const sessionFile = path.join(tmpDir, 'spotify_session.json');

    // Legacy plaintext cookie file -> auto-encrypted on read
    const legacyCookies = [{ name: 'sp_dc', value: 'demo-secret-cookie', domain: '.spotify.com' }];
    fs.writeFileSync(sessionFile, JSON.stringify(legacyCookies), { mode: 0o600 });

    const readCookies = vault.readJson(sessionFile, []);
    assert.deepEqual(readCookies, legacyCookies);

    const diskAfterMigration = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    assert.equal(diskAfterMigration.__braveVault, 1);
    assert.equal(diskAfterMigration.mode, 'aes-256-gcm');
    assert.ok(!fs.readFileSync(sessionFile, 'utf8').includes('demo-secret-cookie'));

    // Key file permissions must be owner-only (0600)
    const keyMode = fs.statSync(vault.keyFilePath).mode & 0o777;
    assert.equal(keyMode, 0o600);

    // Legacy machine-id AES-256-GCM migration test
    const legacyKey = vault._getLegacyMachineKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', legacyKey, iv);
    const secretPayload = JSON.stringify({ spotify: { access_token: 'tok-123' } });
    let enc = cipher.update(secretPayload, 'utf8', 'base64');
    enc += cipher.final('base64');
    const legacyVaultFile = path.join(tmpDir, 'auth_vault.enc');
    fs.writeFileSync(legacyVaultFile, JSON.stringify({
      mode: 'aes-256-gcm',
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      data: enc
    }));

    const migrated = vault.readJson(legacyVaultFile, {});
    assert.deepEqual(migrated, { spotify: { access_token: 'tok-123' } });
    const rewrittenVault = JSON.parse(fs.readFileSync(legacyVaultFile, 'utf8'));
    assert.equal(rewrittenVault.__braveVault, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('DBusWire round-trips MPRIS2 D-Bus method call and PropertiesChanged dict cleanly', () => {
  const DBusWire = require('../backend/services/DBusWire');
  const writer = new DBusWire.WireWriter();
  writer.writeString('org.mpris.MediaPlayer2.Player');
  writer.writeDictSv({
    PlaybackStatus: { sig: 's', val: 'Playing' },
    Metadata: {
      sig: 'a{sv}',
      val: {
        'mpris:trackid': { sig: 'o', val: '/org/mpris/MediaPlayer2/Track/1' },
        'xesam:title': { sig: 's', val: 'Safar' },
        'xesam:artist': { sig: 'as', val: ['Bayaan'] }
      }
    }
  });
  writer.writeStringArray([]);

  const packet = DBusWire.encodeMessage({
    type: DBusWire.MSG_SIGNAL,
    serial: 7,
    path: '/org/mpris/MediaPlayer2',
    iface: 'org.freedesktop.DBus.Properties',
    member: 'PropertiesChanged',
    signature: 'sa{sv}as',
    bodyWriter: writer
  });

  const decoded = DBusWire.tryDecodeMessage(packet);
  assert.ok(decoded);
  assert.equal(decoded.bytesConsumed, packet.length);
  assert.equal(decoded.message.member, 'PropertiesChanged');
  assert.equal(decoded.message.body[0], 'org.mpris.MediaPlayer2.Player');
});

test('Launcher, CDP auth, and leftover removal checks pass', () => {
  const ytmAuthSrc = fs.readFileSync(path.join(ROOT_DIR, 'backend', 'services', 'YTMDevtoolsAuthService.js'), 'utf8');
  assert.equal(ytmAuthSrc.includes('--remote-allow-origins'), false);
  assert.equal(ytmAuthSrc.includes('--remote-debugging-address=127.0.0.1'), true);

  const npmBinSrc = fs.readFileSync(path.join(ROOT_DIR, 'bin', 'brave-music.js'), 'utf8');
  assert.equal(npmBinSrc.includes('--no-sandbox'), false);
  assert.equal(npmBinSrc.includes('--disable-gpu-sandbox'), false);
  assert.equal(npmBinSrc.includes('ELECTRON_DISABLE_SECURITY_WARNINGS'), false);
  assert.equal(npmBinSrc.includes('CHROME_DESKTOP'), true);

  const runShSrc = fs.readFileSync(path.join(ROOT_DIR, 'run.sh'), 'utf8');
  assert.equal(runShSrc.includes('unset CHROME_DESKTOP'), true);

  const nodeWrapperSrc = fs.readFileSync(path.join(ROOT_DIR, 'backend', 'bin', 'node'), 'utf8');
  assert.equal(nodeWrapperSrc.startsWith('#!/usr/bin/env bash\n'), true);

  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'tauri-preview')), false);
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'test-castlabs.js')), false);
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'test-widevine-ready.js')), false);
});

test('BraveShieldsRules native adblock-rust aggressive engine and World-0 webview-shields initialize cleanly', () => {
  const rules = require('../backend/services/BraveShieldsRules');
  const status = rules.getEngineStatus();
  assert.equal(status.native, true, 'Expected compiled brave-shields-native (adblock-rust) addon');
  assert.equal(status.aggressive, true);
  assert.ok(status.rulesCount > 100000, `Expected >100k Brave filter rules, got ${status.rulesCount}`);
  assert.ok(status.resourcesCount >= 200, `Expected >=200 scriptlet/redirect resources, got ${status.resourcesCount}`);

  // YouTube & Google ad endpoints must block cleanly while keeping playback & auth intact
  assert.equal(
    rules.evaluateRequest('https://googleads.g.doubleclick.net/pagead/id', 'https://music.youtube.com/', 'script', 'GET').blocked,
    true
  );
  assert.equal(
    rules.evaluateRequest('https://music.youtube.com/youtubei/v1/player/ad_break?key=test', 'https://music.youtube.com/', 'xhr', 'POST').blocked,
    true
  );
  assert.equal(
    rules.evaluateRequest('https://r3---sn.googlevideo.com/videoplayback?id=1&oad=1', 'https://music.youtube.com/', 'media', 'GET').blocked,
    true
  );
  assert.equal(
    rules.evaluateRequest('https://music.youtube.com/youtubei/v1/player?prettyPrint=false', 'https://music.youtube.com/', 'xhr', 'POST').blocked,
    false
  );
  assert.equal(
    rules.evaluateRequest('https://accounts.google.com/ServiceLogin', 'https://music.youtube.com/', 'mainFrame', 'GET').blocked,
    false
  );

  // Spotify ad endpoints must block/redirect without blocking normal Web Player infra
  const spAd = rules.evaluateRequest('https://spclient.wg.spotify.com/ad-logic/flashconfig', 'https://open.spotify.com/', 'xhr', 'GET');
  assert.equal(spAd.blocked, true);
  assert.ok(spAd.redirect);
  assert.equal(
    rules.evaluateRequest('https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy', 'https://open.spotify.com/', 'mainFrame', 'GET').blocked,
    false
  );

  // YouTube Music cosmetic + scriptlet injection payload must compile cleanly
  const ytmCosmetics = rules.getCosmeticResources('https://music.youtube.com/watch?v=test');
  assert.equal(ytmCosmetics.native, true);
  assert.ok(ytmCosmetics.hideSelectors.includes('ytmusic-upsell-dialog-renderer'));
  assert.equal(ytmCosmetics.cssText.includes(':has-text('), false, 'Procedural :has-text must not break pure CSS stylesheet');
  assert.ok(ytmCosmetics.injectedScript.includes('jsonPrune'), 'Expected jsonPrune scriptlet for YTM');
  assert.doesNotThrow(() => new Function(ytmCosmetics.injectedScript));

  // Serializing runShields for World 0 must NOT throw ReferenceError (e.g. hostMatchesRoot)
  const webviewShieldsSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'js', 'webview-shields.js'), 'utf8');
  const runShieldsMatch = webviewShieldsSrc.match(/function runShields\(nativePayload\) \{[\s\S]*?\n\}\n(?=\n\/\/ Bootstrap)/);
  assert.ok(runShieldsMatch, 'runShields definition missing');

  const addedStyles = [];
  const docStub = {
    hidden: false,
    head: { appendChild: (el) => addedStyles.push(el) },
    documentElement: null,
    createElement: () => ({ id: '', textContent: '' }),
    addEventListener: () => {}
  };
  const world0Sandbox = {
    URL,
    WeakSet,
    Set,
    Date,
    Object,
    Array,
    JSON,
    Event: function Event() {},
    Headers: function Headers() { return { delete() {} }; },
    Response: function Response() {},
    XMLHttpRequest: { prototype: { open() {}, send() {} } },
    HTMLMediaElement: { prototype: { play() {} } },
    MutationObserver: function MutationObserver() { return { observe() {}, disconnect() {} }; },
    navigator: { sendBeacon: () => true },
    fetch: async () => ({}),
    open: () => null,
    addEventListener: () => {},
    setTimeout: () => 0,
    setInterval: () => 0,
    console: { log() {}, debug() {}, warn() {}, error() {} },
    location: { hostname: 'music.youtube.com', href: 'https://music.youtube.com/' },
  };
  world0Sandbox.window = world0Sandbox;
  world0Sandbox.self = world0Sandbox;
  world0Sandbox.top = world0Sandbox;
  world0Sandbox.document = docStub;

  assert.doesNotThrow(() => {
    vm.runInNewContext(
      `(${runShieldsMatch[0]})(${JSON.stringify({ cssText: ytmCosmetics.cssText, native: true })});`,
      world0Sandbox
    );
  });
  assert.equal(world0Sandbox.__BRAVE_SHIELDS_INITIALIZED__, true);
  assert.equal(world0Sandbox.__BRAVE_SHIELDS_ENGINE__, 'adblock-rust-aggressive');
  assert.equal(addedStyles.length, 1);

  // Confirm JSON.parse World-0 hook scrubs adPlacements/playerAds/adSlots immediately
  const cleanedParsed = world0Sandbox.JSON.parse('{"videoDetails":{"title":"Song"},"adPlacements":[{"x":1}],"playerAds":[{"y":2}],"adSlots":[{"z":3}]}');
  assert.equal(cleanedParsed.videoDetails.title, 'Song');
  assert.equal('adPlacements' in cleanedParsed, false);
  assert.equal('playerAds' in cleanedParsed, false);
  assert.equal('adSlots' in cleanedParsed, false);
});
