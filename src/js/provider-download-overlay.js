/* Brave Music controls for the provider webviews. Playback stays with the provider. */
(() => {
  if (window.top !== window.self || window.__braveDownloadOverlayInstalled) return;
  const host = location.hostname.toLowerCase();
  const provider = host === 'open.spotify.com' ? 'spotify'
    : host === 'music.youtube.com' ? 'youtube' : '';
  if (!provider) return;
  window.__braveDownloadOverlayInstalled = true;

  const guestBridge = () => {
    if (window.braveMusicProvider?.send) return { postMessage: (raw) => window.braveMusicProvider.send(JSON.parse(raw)) };
    return window.webkit?.messageHandlers?.braveGuest;
  };

  const safeUrl = (value) => {
    try {
      const url = new URL(value, location.href);
      if (url.protocol !== 'https:' || url.username || url.password || url.port) return '';
      if (provider === 'spotify' && url.hostname === 'open.spotify.com' &&
          /^\/(?:intl-[a-z-]+\/)?(?:track|album|playlist)\/[a-zA-Z0-9]+\/?$/.test(url.pathname)) {
        return url.origin + url.pathname;
      }
      if (provider === 'youtube' && ['music.youtube.com', 'www.youtube.com', 'youtube.com'].includes(url.hostname)) {
        const video = url.searchParams.get('v');
        const list = url.searchParams.get('list');
        if (url.pathname === '/watch' && video && /^[\w-]{11}$/.test(video)) {
          return 'https://music.youtube.com/watch?v=' + video;
        }
        if (url.pathname === '/playlist' && list && /^[\w-]+$/.test(list)) {
          return 'https://music.youtube.com/playlist?list=' + list;
        }
      }
    } catch (_) {}
    return '';
  };

  const text = (el) => (el?.textContent || '').trim().replace(/\s+/g, ' ');
  const clean = (s) => String(s || '').trim().slice(0, 300);
  const currentDuration = (player) => {
    const seconds = Number(player?.getDuration?.() || player?.getVideoData?.()?.length_seconds ||
      document.querySelector('audio, video')?.duration || 0);
    return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 0;
  };
  let spotifyCollection = '';
  let playerMetadata = {};
  document.addEventListener('brave-music-player-metadata', (event) => {
    try { playerMetadata = JSON.parse(event.detail); } catch (_) {}
  });
  const firstLink = (root, selector) => {
    for (const el of root?.querySelectorAll(selector) || []) {
      const url = safeUrl(el.href);
      if (url) return { url, title: clean(text(el)) };
    }
    return { url: '', title: '' };
  };

  function getTrack() {
    if (provider === 'spotify') {
      const bar = document.querySelector('[data-testid="now-playing-bar"], [data-testid="now-playing-widget"]');
      if (!bar) return null;
      const track = firstLink(bar, 'a[href*="/track/"]');
      const title = track.title || clean(text(bar.querySelector('[data-testid="context-item-info-title"]')));
      const artist = clean(text(bar.querySelector('[data-testid="context-item-info-artist"], a[href*="/artist/"]')));
      const duration = currentDuration();
      return track.url && title ? { url: track.url, title, artist, duration, collection:spotifyCollection } : null;
    }
    const bar = document.querySelector('ytmusic-player-bar');
    if (!bar) return null;
    let videoId = '';
    let listId = '';
    let data = {};
    try {
      const musicPlayer = document.querySelector('ytmusic-player');
      const player = document.querySelector('#movie_player')
        || musicPlayer?.shadowRoot?.querySelector('#movie_player')
        || musicPlayer?.getPlayerApi?.()
        || musicPlayer?.playerApi;
      data = player?.getVideoData?.() || {};
      videoId = data.video_id || data.videoId || '';
      listId = player?.getPlaylistId?.() || '';
    } catch (_) {}
    data = { ...data, title: data.title || playerMetadata?.title, author: data.author || playerMetadata?.artist };
    videoId = videoId || playerMetadata?.videoId || '';
    listId = listId || playerMetadata?.listId || '';
    const link = firstLink(bar, 'a[href*="/watch?"]');
    const url = /^[\w-]{11}$/.test(videoId) ? 'https://music.youtube.com/watch?v=' + videoId : link.url;
    const title = clean(data.title || text(bar.querySelector('.title, .song-title, .title.ytmusic-player-bar')) || link.title);
    const artist = clean(data.author || text(bar.querySelector('.byline, .subtitle, .subtitle.ytmusic-player-bar')));
    if (!listId && url) {
      const current = new URL(location.href);
      if (current.pathname === '/watch' && current.searchParams.get('v') === new URL(url).searchParams.get('v')) {
        listId = current.searchParams.get('list') || '';
      }
    }
    const collection = /^[\w-]+$/.test(listId) ? 'https://music.youtube.com/playlist?list=' + listId : '';
    return url && title ? { url, title, artist, duration:currentDuration(player), collection } : null;
  }

  if (provider === 'spotify') {
    // Remember the collection explicitly started in Spotify, including when the
    // listener later navigates away or advances to another track.
    const rememberCollection = () => {
      const page = safeUrl(location.href);
      spotifyCollection = page && /\/(playlist|album)\//.test(page) ? page : '';
    };
    document.addEventListener('click', (event) => {
      const target = event.target?.closest?.('button, [role="button"], [data-testid="tracklist-row"]');
      if (!target || target.closest('[data-testid="now-playing-bar"]')) return;
      const label = (target.getAttribute('aria-label') || '').toLowerCase();
      const isPlay = label.startsWith('play') || target.matches('[data-testid="play-button"]');
      if (!isPlay) return;
      rememberCollection();
    }, true);
    document.addEventListener('dblclick', (event) => {
      if (event.target?.closest?.('[data-testid="tracklist-row"], [role="row"]')) rememberCollection();
    }, true);
  }

  function isPlaying() {
    // Ignore provider ad playback and paused or ended media.
    if (document.querySelector('.ad-showing, ytmusic-player-bar[is-advertisement], [data-testid="ad-break"]')) return false;
    for (const media of document.querySelectorAll('audio, video')) {
      if (!media.paused && !media.ended && media.readyState >= 2) return true;
    }
    // Spotify can expose playback state through its transport control.
    if (provider === 'spotify') {
      const pause = document.querySelector('[data-testid="control-button-playpause"][aria-label^="Pause" i]');
      return Boolean(pause && !pause.disabled);
    }
    return false;
  }

  function mount() {
    if (!document.documentElement) return;
    const root = document.createElement('div');
    root.id = 'brave-music-download-overlay';
    root.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;font:14px/1.4 system-ui,sans-serif;';
    const shadow = root.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host { color-scheme:dark; font:14px/1.4 system-ui,sans-serif; }
        * { box-sizing:border-box; }
        [hidden] { display:none !important; }
        button, select { font:inherit; }
        button { cursor:pointer; color:inherit; }
        button:focus-visible, select:focus-visible { outline:2px solid #ff8968; outline-offset:3px; }
        .dock { position:absolute; pointer-events:auto; color:#f0f2f7; }
        .pill { display:flex; align-items:center; padding:4px; gap:2px; border:1px solid #414452;
          border-radius:28px; background:#151822; box-shadow:0 6px 20px #0007; }
        .grip { border:0; background:transparent; color:#a6adbc; width:25px; height:34px;
          display:grid; place-items:center; cursor:grab; touch-action:none; border-radius:18px; }
        .grip:active { cursor:grabbing; }
        .trigger { border:0; background:#fb542b; color:#171018; border-radius:22px; display:flex;
          align-items:center; gap:7px; padding:8px 13px; font-weight:650; }
        .trigger:hover, .submit:hover { background:#ff7653; }
        svg { width:18px; height:18px; flex:none; }
        .panel { position:absolute; width:min(310px, calc(100vw - 24px)); padding:18px;
          max-height:calc(100vh - 16px); overflow:auto; background:#151822; border:1px solid #414452; border-radius:16px;
          box-shadow:0 12px 32px #0008; color:#f0f2f7; }
        .head { display:flex; align-items:center; justify-content:space-between; gap:8px; }
        h2 { margin:0; font-size:19px; font-weight:700; }
        .close { background:transparent; border:0; border-radius:8px; padding:4px 8px; font-size:20px; }
        .meta { margin:12px 0; overflow-wrap:anywhere; }
        .title { font-size:15px; font-weight:650; }
        .muted, .hint { color:#b0b7c7; font-size:12px; }
        .source { margin:9px 0 0; color:#b0b7c7; font-size:12px; overflow-wrap:anywhere; }
        label { display:block; margin:12px 0 5px; font-weight:600; font-size:13px; }
        select { width:100%; -webkit-appearance:none; appearance:none; color-scheme:dark;
          background-color:#0e1017 !important; color:#f0f2f7 !important; border:1px solid #414452;
          background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 16 16'%3E%3Cpath d='m4 6 4 4 4-4' fill='none' stroke='%23b0b7c7' stroke-width='1.5'/%3E%3C/svg%3E");
          background-repeat:no-repeat; background-position:right 10px center; border-radius:8px; padding:9px 30px 9px 10px; }
        option { background:#0e1017; color:#f0f2f7; }
        .submit { width:100%; margin-top:15px; padding:10px; border:0; border-radius:9px;
          background:#fb542b; color:#171018; font-weight:700; }
        .submit:disabled { opacity:.6; cursor:wait; }
        .status { margin:8px 0 0; font-size:13px; overflow-wrap:anywhere; }
      </style>
      <div class="dock" hidden>
        <div class="pill">
          <button class="grip" type="button" aria-label="Move download button. Use arrow keys to reposition." title="Drag to move">
            <svg viewBox="0 0 16 20" fill="currentColor" aria-hidden="true">
              <circle cx="5" cy="5" r="1.4"/><circle cx="11" cy="5" r="1.4"/>
              <circle cx="5" cy="10" r="1.4"/><circle cx="11" cy="10" r="1.4"/>
              <circle cx="5" cy="15" r="1.4"/><circle cx="11" cy="15" r="1.4"/>
            </svg>
          </button>
          <button class="trigger" type="button" aria-haspopup="dialog" aria-expanded="false">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 3v12m-5-5 5 5 5-5M4 17v3h16v-3"/>
            </svg>Download
          </button>
        </div>
        <section class="panel" role="dialog" aria-label="Download music" hidden>
          <div class="head"><h2>Download music</h2><button class="close" type="button" aria-label="Close download options">×</button></div>
          <div class="meta"><div class="title"></div><div class="muted artist"></div></div>
          <p class="source" role="status" aria-live="polite"></p>
          <label for="scope">Download</label>
          <select id="scope"></select>
          <label for="format">Output format</label>
          <select id="format">
            <option value="audio-mp3">MP3</option>
            <option value="audio-m4a">M4A · best available</option>
            <option value="audio-flac">FLAC · converted audio</option>
          </select>
          <div class="bitrate-field">
            <label for="bitrate">MP3 bitrate target</label>
            <select id="bitrate">
              <option value="320">320 kbps</option>
              <option value="256">256 kbps</option>
              <option value="192">192 kbps</option>
              <option value="128">128 kbps</option>
            </select>
          </div>
          <p class="hint">Brave Music finds the closest matching track and automatically picks its best available audio.</p>
          <button class="submit" type="button">Download to library</button>
          <p class="status" role="status" aria-live="polite"></p>
        </section>
      </div>
`;
    document.documentElement.appendChild(root);
    const q = (s) => shadow.querySelector(s);
    const dock = q('.dock'), grip = q('.grip'), trigger = q('.trigger'), panel = q('.panel');
    const scope = q('#scope'), format = q('#format'), bitrate = q('#bitrate');
    const submit = q('.submit'), status = q('.status');
    if (window.braveMusicProvider?.onResult) {
      window.braveMusicProvider.onResult((result) => {
        if (!result) return;
        if (result.type === 'provider_formats') window.__braveProviderFormatsResult?.(result);
        if (result.type === 'provider_download') window.__braveProviderDownloadResult?.(result);
      });
    }
    format.addEventListener('change', () => { q('.bitrate-field').hidden = format.value !== 'audio-mp3'; place(); });
    const key = 'brave-music-download-position';
    let position = { x: 0.94, y: 0.24 };
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) position = saved;
    } catch (_) {}
    let track = null, snapshot = null, dragging = null, pending = false, requestId = 0;

    function place() {
      const w = dock.offsetWidth || 135, h = 44;
      const maxX = Math.max(8, innerWidth - w - 8), maxY = Math.max(8, innerHeight - h - 8);
      const x = Math.max(8, Math.min(maxX, position.x * innerWidth - w / 2));
      const y = Math.max(8, Math.min(maxY, position.y * innerHeight - h / 2));
      dock.style.left = x + 'px'; dock.style.top = y + 'px';
      const pw = Math.min(310, innerWidth - 24);
      const ph = panel.offsetHeight || 300;
      let panelX, panelY;
      if (x >= pw + 16) {
        panelX = x - pw - 8;
        panelY = Math.max(8, Math.min(y, innerHeight - ph - 8));
      } else if (x + w + pw + 16 <= innerWidth) {
        panelX = x + w + 8;
        panelY = Math.max(8, Math.min(y, innerHeight - ph - 8));
      } else {
        panelX = Math.max(8, Math.min(innerWidth - pw - 8, x));
        panelY = y + h + 8 + ph <= innerHeight - 8 ? y + h + 8 : Math.max(8, y - ph - 8);
      }
      panel.style.left = (panelX - x) + 'px';
      panel.style.top = (panelY - y) + 'px';
    }
    function save() {
      try { localStorage.setItem(key, JSON.stringify(position)); } catch (_) {}
    }
    window.__braveSetOverlayPosition = (x, y) => {
      if (dragging || !Number.isFinite(x) || !Number.isFinite(y)) return;
      position = { x:Math.max(0, Math.min(1, x)), y:Math.max(0, Math.min(1, y)) };
      try { localStorage.setItem(key, JSON.stringify(position)); } catch (_) {}
      place();
    };
    function moveTo(x, y) {
      position = { x: Math.max(0, Math.min(1, x / innerWidth)), y: Math.max(0, Math.min(1, y / innerHeight)) };
      place();
    }
    grip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const r = dock.getBoundingClientRect();
      dragging = { dx: e.clientX - r.left - r.width / 2, dy: e.clientY - r.top - 22 };
      grip.setPointerCapture(e.pointerId);
    });
    grip.addEventListener('pointermove', (e) => {
      if (dragging) moveTo(e.clientX - dragging.dx, e.clientY - dragging.dy);
    });
    const finishDrag = () => { if (dragging) { dragging = null; save(); } };
    grip.addEventListener('pointerup', finishDrag);
    grip.addEventListener('pointercancel', finishDrag);
    grip.addEventListener('lostpointercapture', finishDrag);
    grip.addEventListener('keydown', (e) => {
      const delta = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[e.key];
      if (!delta) return;
      e.preventDefault();
      moveTo(position.x * innerWidth + delta[0], position.y * innerHeight + delta[1]); save();
    });
    function close(restoreFocus = true) {
      panel.hidden = true; trigger.setAttribute('aria-expanded', 'false'); snapshot = null;
      if (restoreFocus && !dock.hidden) trigger.focus();
    }
    trigger.addEventListener('click', () => {
      if (!panel.hidden) { close(); return; }
      if (!track) return;
      snapshot = { ...track };
      q('.title').textContent = snapshot.title;
      q('.artist').textContent = snapshot.artist || (provider === 'spotify' ? 'Spotify' : 'YouTube Music');
      q('.source').textContent = provider === 'spotify'
        ? 'Finding the closest match and best available audio…'
        : 'Best available audio will be selected automatically.';
      scope.replaceChildren();
      scope.add(new Option('Current track', 'track'));
      if (snapshot.collection) scope.add(new Option('Current playlist, mix or album', 'collection'));
      status.textContent = pending ? 'Download in progress…' : '';
      submit.disabled = pending || !snapshot.url;
      if (!snapshot.url) q('.source').textContent = 'Track link unavailable. Try again when the player updates.';
      panel.hidden = false; trigger.setAttribute('aria-expanded', 'true');
      place(); q('.close').focus();
    });
    scope.addEventListener('change', () => {
      q('.source').textContent = scope.value === 'collection'
        ? 'Each track will use its best available audio automatically.'
        : 'Best available audio will be selected automatically.';
    });
    q('.close').addEventListener('click', () => close());
    shadow.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) close(); });
    submit.addEventListener('click', () => {
      if (!snapshot?.url || pending) return;
      const collection = scope.value === 'collection';
      const url = collection ? snapshot.collection : snapshot.url;
      const bridge = guestBridge();
      if (!safeUrl(url) || !bridge?.postMessage) {
        status.textContent = 'Download is unavailable in this webview.'; return;
      }
      pending = true; submit.disabled = true; status.textContent = 'Starting download…';
      requestId = Date.now();
      try {
        bridge.postMessage(JSON.stringify({ type:'provider_download', url, format:format.value,
          audioBitrate:format.value === 'audio-mp3' ? Number(bitrate.value) : null,
          isPlaylist:collection,
          trackMetadata:collection ? null : { title:snapshot.title, artist:snapshot.artist, duration:snapshot.duration },
          requestId }));
      } catch (_) {
        pending = false; submit.disabled = false; status.textContent = 'Could not start download. Try again.';
      }
    });
    window.__braveProviderDownloadResult = (result) => {
      if (!result || result.requestId !== requestId) return;
      pending = false; submit.disabled = false;
      status.textContent = result.success ? 'Download started. Check the desktop library.' : (result.error || 'Download failed. Try again.');
    };
    function update() {
      const playing = isPlaying();
      const next = playing ? (getTrack() || { url:'', title:clean(navigator.mediaSession?.metadata?.title) || 'Playing music', artist:clean(navigator.mediaSession?.metadata?.artist), collection:'' }) : null;
      if (!next) {
        if (!dock.hidden) close(false);
        dock.hidden = true; track = null; return;
      }
      if (snapshot && (snapshot.url !== next.url || snapshot.collection !== next.collection)) close(false);
      track = next;
      if (dock.hidden) { dock.hidden = false; place(); }
    }
    addEventListener('resize', place);
    update();
    setInterval(update, 750);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once:true });
  else mount();
})();
