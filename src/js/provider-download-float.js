/* Brave Music — Minimized Download Float & Contextual Transfer Popup */
(() => {
  if (window.top !== window.self || window.__braveDownloadFloatInstalled) return;
  const host = (location.hostname || '').toLowerCase();
  const provider = host === 'open.spotify.com'
    ? 'spotify'
    : (host === 'music.youtube.com' ? 'youtube' : '');
  if (!provider) return;
  window.__braveDownloadFloatInstalled = true;

  const postBridge = (payload) => {
    try {
      const mh = window.webkit?.messageHandlers?.braveGuest;
      if (mh && typeof mh.postMessage === 'function') {
        mh.postMessage(JSON.stringify(payload));
        return true;
      }
      if (window.braveMusicProvider?.send) {
        window.braveMusicProvider.send(payload);
        return true;
      }
    } catch (_) {}
    return false;
  };

  // Dismiss native top-right permissions popover when interacting with provider content
  document.addEventListener('pointerdown', () => {
    postBridge({ type: 'dismiss_popups' });
  }, { capture: true, passive: true });

  const isAuthOrChallenge = () => {
    const h = (location.hostname || '').toLowerCase();
    const u = (location.href || '').toLowerCase();
    return (
      h.includes('accounts.google.') ||
      h.includes('accounts.spotify.') ||
      h.includes('challenge.') ||
      h.includes('challenges.cloudflare.') ||
      u.includes('/signin') ||
      u.includes('/login') ||
      u.includes('/captcha')
    );
  };

  const cleanText = (s, max = 180) => String(s || '').trim().replace(/\s+/g, ' ').slice(0, max);

  const safeHttpsUrl = (raw) => {
    try {
      const u = new URL(raw, location.href);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
      return u.href;
    } catch (_) {
      return '';
    }
  };

  const canonicalizeUrl = (raw, kind) => {
    try {
      const u = new URL(raw, location.href);
      if (u.protocol !== 'https:' || u.username || u.password || u.port) return '';
      if (provider === 'spotify') {
        if (u.hostname !== 'open.spotify.com') return '';
        const m = u.pathname.match(/^\/(?:intl-[a-z-]+\/)?(track|album|playlist|episode|artist)\/([A-Za-z0-9]+)/i);
        if (!m) return '';
        const type = m[1].toLowerCase();
        const id = m[2];
        if (kind === 'collection' && ['album', 'playlist', 'artist'].includes(type)) {
          return `https://open.spotify.com/${type}/${id}`;
        }
        if (kind === 'track' && ['track', 'episode'].includes(type)) {
          return `https://open.spotify.com/${type}/${id}`;
        }
        return `https://open.spotify.com/${type}/${id}`;
      }
      if (!['music.youtube.com', 'www.youtube.com', 'youtube.com'].includes(u.hostname)) return '';
      const v = u.searchParams.get('v') || '';
      const list = u.searchParams.get('list') || '';
      if (kind === 'collection' && /^[\w-]+$/.test(list)) {
        return `https://music.youtube.com/playlist?list=${list}`;
      }
      if (kind === 'track' && /^[\w-]{11}$/.test(v)) {
        return `https://music.youtube.com/watch?v=${v}`;
      }
      return '';
    } catch (_) {
      return '';
    }
  };

  const canonicalizeAnySupportedUrl = (raw) => {
    try {
      const u = new URL(String(raw || '').trim());
      if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
      const h = u.hostname.toLowerCase();
      if (h === 'youtu.be') {
        const vid = u.pathname.replace(/^\/+/, '').split('/')[0] || '';
        return /^[\w-]{11}$/.test(vid) ? { url: `https://music.youtube.com/watch?v=${vid}`, isPlaylist: false } : null;
      }
      if (['music.youtube.com', 'www.youtube.com', 'youtube.com'].includes(h)) {
        const list = u.searchParams.get('list') || '';
        const v = u.searchParams.get('v') || '';
        if (u.pathname === '/playlist' && /^[\w-]+$/.test(list)) return { url: `https://music.youtube.com/playlist?list=${list}`, isPlaylist: true };
        if (/^[\w-]{11}$/.test(v)) {
          return { url: `https://music.youtube.com/watch?v=${v}${/^[\w-]+$/.test(list) ? `&list=${list}` : ''}`, isPlaylist: false };
        }
        return null;
      }
      if (h === 'open.spotify.com') {
        const m = u.pathname.match(/^\/(?:intl-[a-z-]+\/)?(track|album|playlist|episode|artist)\/([A-Za-z0-9]+)/i);
        if (!m) return null;
        const type = m[1].toLowerCase();
        return { url: `https://open.spotify.com/${type}/${m[2]}`, isPlaylist: ['album', 'playlist', 'artist'].includes(type) };
      }
      if (h === 'spotify.link' || h === 'spotify.app.link') {
        return { url: u.href, isPlaylist: false };
      }
      return null;
    } catch (_) {
      return null;
    }
  };

  let bridgeMeta = window.__braveLastBridgeMeta || null;
  window.__braveSetBridgeMeta = (meta) => {
    if (meta && typeof meta === 'object') {
      bridgeMeta = {
        url: cleanText(meta.trackUrl || meta.url || '', 500),
        title: cleanText(meta.title || '', 180),
        artist: cleanText(meta.artist || '', 180),
        thumbnail: safeHttpsUrl(meta.artwork || meta.thumbnail || ''),
        duration: Number(meta.duration) > 0 ? Math.round(Number(meta.duration)) : 0,
      };
      window.__braveLastBridgeMeta = bridgeMeta;
    }
  };

  let rememberedSpotifyCollection = null;
  if (provider === 'spotify') {
    const captureSpotifyCollection = () => {
      const url = canonicalizeUrl(location.href, 'collection');
      if (!url || !/\/(playlist|album|artist)\//.test(url)) return;
      const titleEl = document.querySelector('[data-testid="entityTitle"] h1, [data-testid="entityTitle"], main h1');
      const imgEl = document.querySelector('[data-testid="entity-image"] img, main section img[src*="scdn.co"], main section img');
      const subEl = document.querySelector('[data-testid="creator-link"], [data-testid="entity-subtitle"]');
      const rows = Array.from(document.querySelectorAll('[data-testid="tracklist-row"]')).slice(0, 100);
      const collectionTracks = rows.map((row) => {
        const tLink = row.querySelector('a[data-testid="internal-track-link"] div, a[data-testid="internal-track-link"], [data-testid="tracklist-row"] div[dir="auto"]');
        const aLinks = Array.from(row.querySelectorAll('a[href*="/artist/"]')).map((a) => cleanText(a.textContent, 80)).filter(Boolean);
        const rImg = row.querySelector('img');
        const t = cleanText(tLink?.textContent || '', 160);
        if (!t) return null;
        return {
          title: t,
          artist: [...new Set(aLinks)].join(', ') || 'Spotify',
          duration: 0,
          thumbnail: safeHttpsUrl(rImg?.src || ''),
        };
      }).filter(Boolean);
      const title = cleanText(titleEl?.textContent || '', 160);
      if (title || url) {
        rememberedSpotifyCollection = {
          url,
          title: title || 'Spotify Collection',
          artist: cleanText(subEl?.textContent || '', 120) || (collectionTracks.length ? `${collectionTracks.length} tracks` : 'Spotify'),
          thumbnail: safeHttpsUrl(imgEl?.src || ''),
          collectionTracks,
        };
      }
    };
    setInterval(captureSpotifyCollection, 1200);
  }

  let lastYouTubeTrack = null;

  function extractYouTubeContext() {
    let track = null;
    let collection = null;

    const bar = document.querySelector('ytmusic-player-bar');
    let player = null;
    let data = {};
    try {
      const musicPlayer = document.querySelector('ytmusic-player');
      player = document.querySelector('#movie_player')
        || musicPlayer?.shadowRoot?.querySelector('#movie_player')
        || musicPlayer?.getPlayerApi?.()
        || musicPlayer?.playerApi;
      data = player?.getVideoData?.() || {};
    } catch (_) {}

    let videoId = data.video_id || data.videoId || '';
    let listId = '';
    try { listId = player?.getPlaylistId?.() || ''; } catch (_) {}

    if (!videoId) {
      try {
        const cur = new URL(location.href);
        const qv = cur.searchParams.get('v') || '';
        if (/^[\w-]{11}$/.test(qv)) videoId = qv;
      } catch (_) {}
    }
    if (!videoId) {
      try {
        const titleLink = document.querySelector('#movie_player a.ytp-title-link[href*="v="]');
        if (titleLink?.href) {
          const qv = new URL(titleLink.href).searchParams.get('v') || '';
          if (/^[\w-]{11}$/.test(qv)) videoId = qv;
        }
      } catch (_) {}
    }

    if (bar) {
      const barLink = bar.querySelector('a[href*="/watch?"]');
      const hrefUrl = barLink?.href || '';
      if (!videoId && hrefUrl) {
        try { videoId = new URL(hrefUrl).searchParams.get('v') || ''; } catch (_) {}
      }
      const thumbImg = bar.querySelector('img.image, img');
      if (!videoId && thumbImg?.src) {
        const m = thumbImg.src.match(/\/vi(?:_webp)?\/([\w-]{11})\//);
        if (m) videoId = m[1];
      }
      const title = cleanText(
        data.title
        || bar.querySelector('.title.ytmusic-player-bar, .song-title, .title')?.textContent
        || barLink?.textContent
      );
      const rawByline = cleanText(
        bar.querySelector('.byline.ytmusic-player-bar, .subtitle.ytmusic-player-bar, .byline')?.textContent
        || data.author
      );
      const artist = rawByline.split('•')[0]?.trim() || rawByline || 'YouTube Music';
      const thumbnail = safeHttpsUrl(
        thumbImg?.src && !thumbImg.src.startsWith('data:')
          ? thumbImg.src
          : (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : '')
      );
      let duration = 0;
      try {
        const d = Number(player?.getDuration?.() || data.length_seconds || document.querySelector('video, audio')?.duration || 0);
        if (Number.isFinite(d) && d > 0) duration = Math.round(d);
      } catch (_) {}
      const trackUrl = /^[\w-]{11}$/.test(videoId) ? `https://music.youtube.com/watch?v=${videoId}` : '';
      if (trackUrl && title) {
        track = { url: trackUrl, title, artist, duration, thumbnail };
        lastYouTubeTrack = track;
      } else if (title && lastYouTubeTrack && lastYouTubeTrack.title === title) {
        track = { ...lastYouTubeTrack, artist: artist || lastYouTubeTrack.artist, thumbnail: thumbnail || lastYouTubeTrack.thumbnail };
      }
    }

    // Collection from current /playlist page, /browse/VL... page, or active playlist ID
    let curUrl = null;
    try { curUrl = new URL(location.href); } catch (_) {}
    const hdr = document.querySelector('ytmusic-responsive-header-renderer, ytmusic-detail-header-renderer, ytmusic-editable-playlist-detail-header-renderer');
    let hdrList = '';
    try {
      const hdrHref = hdr?.querySelector('a[href*="list="]')?.href || '';
      if (hdrHref) hdrList = new URL(hdrHref).searchParams.get('list') || '';
    } catch (_) {}
    const browseVl = curUrl?.pathname?.startsWith('/browse/VL') ? curUrl.pathname.slice('/browse/VL'.length).split('/')[0] : '';
    const pageList = curUrl?.searchParams.get('list') || browseVl || hdrList || '';
    const isOnPlaylistPage = curUrl?.pathname === '/playlist' || curUrl?.pathname?.startsWith('/browse/') || Boolean(hdr);
    const activeList = isOnPlaylistPage && pageList ? pageList : (pageList || listId);
    if (/^[\w-]+$/.test(activeList)) {
      const colTitle = isOnPlaylistPage
        ? cleanText(hdr?.querySelector('h1, .title')?.textContent || document.title.replace(/\s*-\s*YouTube Music$/i, ''))
        : (activeList.startsWith('RD') ? 'Current Radio / Mix' : 'Current Playlist');
      const colThumb = safeHttpsUrl(
        hdr?.querySelector('img')?.src
        || track?.thumbnail
        || ''
      );
      const colSub = cleanText(
        hdr?.querySelector('.strapline, .subtitle, .second-subtitle')?.textContent || 'YouTube Music Playlist'
      );
      const collectionUrl = (/^RD/i.test(activeList) && track?.id)
        ? `https://music.youtube.com/watch?v=${track.id}&list=${activeList}`
        : `https://music.youtube.com/playlist?list=${activeList}`;
      collection = {
        url: collectionUrl,
        title: colTitle || 'YouTube Music Playlist',
        artist: colSub.replace(/\s*•\s*/g, ' · ') || 'YouTube Music',
        thumbnail: colThumb,
        collectionTracks: [],
      };
    }

    return { track, collection };
  }

  function extractSpotifyContext() {
    let track = null;
    let collection = null;

    const msMeta = navigator.mediaSession?.metadata;

    let trackUrl = '';
    const trackHrefSelectors = [
      '[data-testid="now-playing-widget"] a[href*="/track/"]',
      '[data-testid="now-playing-widget"] a[href*="/episode/"]',
      '[data-testid="now-playing-bar"] a[href*="/track/"]',
      '[aria-label*="Now playing"] a[href*="/track/"]',
      'aside a[href*="/track/"]',
      'footer a[data-testid="context-item-link"][href*="/track/"]',
      'footer a[href*="/track/"]',
      '[data-testid="tracklist-row"][aria-selected="true"] a[href*="/track/"]',
    ];
    for (const sel of trackHrefSelectors) {
      const href = document.querySelector(sel)?.getAttribute('href');
      if (href) {
        trackUrl = canonicalizeUrl(href, 'track');
        if (trackUrl) break;
      }
    }

    if (!trackUrl) {
      const pageTrack = canonicalizeUrl(location.href, 'track');
      if (pageTrack) trackUrl = pageTrack;
    }
    if (!trackUrl && bridgeMeta?.url) {
      trackUrl = canonicalizeUrl(bridgeMeta.url, 'track');
    }

    const domTitle = cleanText(
      document.querySelector('[data-testid="now-playing-widget"] [data-testid="context-item-info-title"]')?.textContent
      || document.querySelector('[data-testid="context-item-info-title"]')?.textContent
      || document.querySelector('[data-testid="nowplaying-track-link"]')?.textContent
      || document.querySelector('[data-testid="context-item-link"]')?.textContent
      || document.querySelector('aside [data-testid="context-item-info-title"]')?.textContent
      || document.querySelector('[data-testid="NPV_Panel_OpenDiv"] a[href*="/track/"], [data-testid="NPV_Panel_OpenDiv"] a[href*="/album/"]')?.textContent
      || document.querySelector('aside h2 a, aside section a[href*="/album/"]')?.textContent
      || (trackUrl && location.pathname.includes('/track/') ? document.querySelector('[data-testid="entityTitle"] h1, main h1')?.textContent : '')
    );
    const primaryArtistNodes = Array.from(document.querySelectorAll(
      '[data-testid="now-playing-widget"] [data-testid="context-item-info-artist"], [data-testid="now-playing-widget"] [data-testid="context-item-info-subtitles"] a, [data-testid="context-item-info-artist"]'
    ));
    const rightArtistNodes = primaryArtistNodes.length > 0
      ? []
      : Array.from(document.querySelectorAll('[data-testid="NPV_Panel_OpenDiv"] a[href*="/artist/"]')).slice(0, 3);
    const artistNodes = primaryArtistNodes.length > 0 ? primaryArtistNodes : rightArtistNodes;
    const domArtists = [...new Set(artistNodes.map((n) => cleanText(n.textContent, 80)).filter(Boolean))].join(', ');
    const fallbackArtist = cleanText(document.querySelector('[data-testid="now-playing-widget"] [data-testid="context-item-info-subtitles"], [data-testid="context-item-info-subtitles"]')?.textContent || '');
    const domArt = safeHttpsUrl(
      document.querySelector('[data-testid="now-playing-widget"] img, [data-testid="cover-art-image"], [data-testid="NPV_Panel_OpenDiv"] img[src*="scdn.co"], aside img[src*="scdn.co"]')?.getAttribute('src')
      || ''
    );
    let duration = 0;
    try {
      const d = Number(document.querySelector('audio')?.duration || 0);
      if (Number.isFinite(d) && d > 0) duration = Math.round(d);
    } catch (_) {}

    const msTitle = cleanText(msMeta?.title || '');
    const msArtist = cleanText(msMeta?.artist || '');
    const msArt = Array.isArray(msMeta?.artwork) && msMeta.artwork.length > 0
      ? safeHttpsUrl(msMeta.artwork[msMeta.artwork.length - 1]?.src || msMeta.artwork[0]?.src || '')
      : '';

    const finalTitle = domTitle || msTitle || bridgeMeta?.title || '';
    const finalArtist = domArtists || fallbackArtist || msArtist || bridgeMeta?.artist || 'Spotify';
    const finalThumb = domArt || msArt || bridgeMeta?.thumbnail || '';

    // Always surface the loaded/playing Spotify track even when Spotify's bar links to /album/ rather than /track/
    if (finalTitle) {
      const resolvedUrl = trackUrl || `https://open.spotify.com/search/${encodeURIComponent(
        finalArtist && finalArtist !== 'Spotify' ? `${finalTitle} ${finalArtist}` : finalTitle
      )}`;
      track = {
        url: resolvedUrl,
        title: finalTitle,
        artist: finalArtist,
        thumbnail: finalThumb,
        duration: duration || bridgeMeta?.duration || 0,
      };
    }

    const colUrl = canonicalizeUrl(location.href, 'collection');
    if (colUrl && /\/(playlist|album|artist)\//.test(colUrl)) {
      if (rememberedSpotifyCollection && rememberedSpotifyCollection.url === colUrl) {
        collection = rememberedSpotifyCollection;
      } else {
        const titleEl = document.querySelector('[data-testid="entityTitle"] h1, [data-testid="entityTitle"], main h1');
        const imgEl = document.querySelector('[data-testid="entity-image"] img, main section img[src*="scdn.co"], main section img');
        const subEl = document.querySelector('[data-testid="creator-link"], [data-testid="entity-subtitle"]');
        const colTitle = cleanText(titleEl?.textContent || document.title.replace(/\s*[-–|]\s*Spotify.*$/i, ''), 160);
        collection = {
          url: colUrl,
          title: colTitle || 'Spotify Collection',
          artist: cleanText(subEl?.textContent || '', 120) || 'Spotify',
          thumbnail: safeHttpsUrl(imgEl?.getAttribute('src') || finalThumb),
          collectionTracks: rememberedSpotifyCollection?.url === colUrl ? rememberedSpotifyCollection.collectionTracks : [],
        };
      }
    } else if (rememberedSpotifyCollection?.url) {
      collection = rememberedSpotifyCollection;
    }

    return { track, collection };
  }

  function getDownloadContext() {
    try {
      if (provider === 'youtube') return extractYouTubeContext();
      return extractSpotifyContext();
    } catch (_) {
      return { track: null, collection: null };
    }
  }

  function mount() {
    if (!document.documentElement || document.getElementById('brave-download-float-root')) return;

    const SVG_NS = 'http://www.w3.org/2000/svg';
    const el = (tag, attrs = {}, children = []) => {
      const node = document.createElement(tag);
      for (const [k, v] of Object.entries(attrs)) {
        if (v === false || v === null || v === undefined) continue;
        if (k === 'text') node.textContent = String(v);
        else if (k === 'hidden') node.hidden = Boolean(v);
        else if (k === 'dataset') {
          for (const [dk, dv] of Object.entries(v)) node.dataset[dk] = String(dv);
        } else node.setAttribute(k, v === true ? '' : String(v));
      }
      for (const child of children) {
        if (child) node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
      }
      return node;
    };
    const svgEl = (tag, attrs = {}, children = []) => {
      const node = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) {
        if (v === false || v === null || v === undefined) continue;
        node.setAttribute(k, String(v));
      }
      for (const child of children) {
        if (child) node.appendChild(child);
      }
      return node;
    };

    const setDownloadIcon = (iconSvg) => {
      iconSvg.replaceChildren(
        svgEl('path', { d: 'M12 3v12' }),
        svgEl('path', { d: 'm7 10 5 5 5-5' }),
        svgEl('path', { d: 'M4 19h16' }),
      );
    };
    const setCheckIcon = (iconSvg) => {
      iconSvg.replaceChildren(
        svgEl('path', { class: 'check-path', d: 'm5 12 5 5L20 7' }),
      );
    };

    const hostEl = document.createElement('div');
    hostEl.id = 'brave-download-float-root';
    hostEl.style.cssText = 'position:fixed;inset:0;z-index:2147483640;pointer-events:none;font-family:"BraveSans",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:13px;line-height:1.4;color:#ffffff;';
    const shadow = hostEl.attachShadow({ mode: 'open' });

    const CIRCUMFERENCE = 2 * Math.PI * 18;
    const styleEl = document.createElement('style');
    styleEl.textContent = `:host {
          color-scheme: dark;
          font-family: 'BraveSans', 'Noto Sans', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif !important;
          font-size: 13px;
          line-height: 1.4;
          -webkit-font-smoothing: antialiased;
        }
        *, *::before, *::after {
          box-sizing: border-box;
          font-family: 'BraveSans', 'Noto Sans', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
        }
        button, input { font-family: inherit; }
        [hidden] { display: none !important; }

        .float-anchor {
          position: fixed;
          pointer-events: auto;
          touch-action: none;
          user-select: none;
          z-index: 2;
        }

        /* Minimized Rounded Icon -> Animated Hover Capsule */
        .fab {
          position: relative;
          height: 44px;
          min-width: 44px;
          padding: 0 12px;
          border-radius: 999px;
          border: 1px solid rgba(255, 255, 255, 0.2);
          background: #16181d;
          color: #ffffff;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 0;
          cursor: pointer;
          box-shadow: 0 10px 28px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.08);
          transition:
            padding 220ms cubic-bezier(0.22, 1, 0.36, 1),
            background-color 150ms ease,
            border-color 150ms ease,
            transform 200ms cubic-bezier(0.22, 1, 0.36, 1),
            box-shadow 200ms ease;
          outline: none;
        }
        .float-anchor.is-open:not(.is-downloading) .fab {
          padding: 0 !important;
          width: 44px !important;
          gap: 0 !important;
        }
        .float-anchor.is-open:not(.is-downloading) .fab-label {
          max-width: 0 !important;
          opacity: 0 !important;
          margin-left: 0 !important;
        }
        .fab:hover,
        .fab:focus-visible,
        .float-anchor.is-open .fab {
          background: #222630;
          border-color: rgba(255, 255, 255, 0.36);
          box-shadow: 0 14px 34px rgba(0, 0, 0, 0.75), 0 0 0 3px rgba(255, 255, 255, 0.07);
        }
        .fab:hover,
        .fab:focus-visible {
          padding: 0 15px 0 13px;
          gap: 7px;
        }
        .fab:active { transform: scale(0.94); }
        .fab:focus-visible { outline: 2px solid #ffffff; outline-offset: 2px; }
        .fab.is-dragging { cursor: grabbing; transform: scale(1.04); }

        /* Start & Complete Floating Effects */
        .fab-fx-ripple {
          position: absolute;
          inset: -2px;
          border-radius: 999px;
          border: 1.5px solid rgba(255, 255, 255, 0.75);
          pointer-events: none;
          opacity: 0;
        }
        .fab.fx-start .fab-fx-ripple {
          animation: bmStartRipple 640ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
        .fab.fx-complete .fab-fx-ripple {
          animation: bmCompleteRipple 680ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
        .fab.fx-complete {
          animation: bmFabCompletePop 420ms cubic-bezier(0.22, 1, 0.36, 1);
        }
        .fab-sparks {
          position: absolute;
          inset: -14px;
          pointer-events: none;
          opacity: 0;
        }
        .fab.fx-complete .fab-sparks {
          animation: bmSparksFade 560ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
        .fab-sparks line {
          stroke: #ffffff;
          stroke-width: 2;
          stroke-linecap: round;
        }

        /* Numbered Queue / Added Counter Indicator Badge (1, 2, 3...) */
        .fab-count-badge {
          position: absolute;
          top: -5px;
          right: -5px;
          min-width: 19px;
          height: 19px;
          padding: 0 5px;
          border-radius: 999px;
          background: #ffffff;
          color: #111317;
          border: 2px solid #16181d;
          font-size: 10.5px;
          font-weight: 700;
          font-variant-numeric: tabular-nums;
          line-height: 15px;
          text-align: center;
          box-shadow: 0 3px 10px rgba(0, 0, 0, 0.65);
          pointer-events: none;
          z-index: 4;
        }
        .fab-count-badge.badge-pop {
          animation: bmBadgePop 320ms cubic-bezier(0.22, 1, 0.36, 1) both;
        }
        .float-anchor.is-downloading .fab-count-badge {
          background: #f3f4f6;
        }

        @keyframes bmStartRipple {
          0% { opacity: 0.85; transform: scale(0.92); }
          100% { opacity: 0; transform: scale(1.75); }
        }
        @keyframes bmCompleteRipple {
          0% { opacity: 0.95; transform: scale(0.95); border-width: 2px; }
          100% { opacity: 0; transform: scale(1.9); border-width: 1px; }
        }
        @keyframes bmFabCompletePop {
          0% { transform: scale(0.9); }
          50% { transform: scale(1.1); }
          100% { transform: scale(1); }
        }
        @keyframes bmSparksFade {
          0% { opacity: 0; transform: scale(0.55) rotate(-12deg); }
          30% { opacity: 1; }
          100% { opacity: 0; transform: scale(1.18) rotate(8deg); }
        }
        @keyframes bmBadgePop {
          0% { opacity: 0.4; transform: scale(0.55); }
          65% { opacity: 1; transform: scale(1.22); }
          100% { opacity: 1; transform: scale(1); }
        }

        .fab-ring {
          position: absolute;
          inset: -2px;
          width: 48px;
          height: 48px;
          pointer-events: none;
          transform: rotate(-90deg);
          opacity: 0;
          transition: opacity 180ms ease;
        }
        .float-anchor.is-downloading .fab:not(:hover):not(:focus-visible) .fab-ring {
          opacity: 1;
        }
        .fab-ring circle {
          fill: none;
          stroke-width: 2.2;
        }
        .fab-ring .track { stroke: rgba(255, 255, 255, 0.14); }
        .fab-ring .prog {
          stroke: #ffffff;
          stroke-linecap: round;
          stroke-dasharray: ${CIRCUMFERENCE.toFixed(2)};
          stroke-dashoffset: ${CIRCUMFERENCE.toFixed(2)};
          transition: stroke-dashoffset 200ms cubic-bezier(0.2, 0, 0, 1);
        }

        .fab-icon {
          width: 18px;
          height: 18px;
          flex-shrink: 0;
          transition: transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
        }
        .fab:hover .fab-icon { transform: translateY(1px); }

        .fab-label {
          display: inline-block;
          max-width: 0;
          opacity: 0;
          overflow: hidden;
          white-space: nowrap;
          font-size: 12.5px;
          font-weight: 600;
          letter-spacing: -0.01em;
          color: #ffffff;
          font-variant-numeric: tabular-nums;
          transform: translateX(-4px);
          transition:
            max-width 220ms cubic-bezier(0.22, 1, 0.36, 1),
            opacity 160ms ease,
            transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
        }
        .fab:hover .fab-label,
        .fab:focus-visible .fab-label {
          max-width: 112px;
          opacity: 1;
          transform: translateX(0);
        }

        /* Animated Smart Popup Downloading Screen */
        .popover {
          position: fixed;
          width: min(324px, calc(100vw - 24px));
          max-height: calc(100vh - 24px);
          overflow-y: auto;
          background: #16181d;
          border: 1px solid rgba(255, 255, 255, 0.16);
          border-radius: 14px;
          padding: 14px;
          color: #ffffff;
          box-shadow: 0 20px 48px rgba(0, 0, 0, 0.78);
          pointer-events: auto;
          transform-origin: bottom right;
          animation: bmPopIn 180ms cubic-bezier(0.2, 0, 0, 1) both;
          z-index: 3;
        }
        @keyframes bmPopIn {
          from { opacity: 0; transform: translateY(8px) scale(0.97); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes bmStaggerIn {
          from { opacity: 0; transform: translateY(5px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes bmMediaSwap {
          from { opacity: 0; transform: translateY(4px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes bmCheckDraw {
          from { stroke-dashoffset: 24; }
          to { stroke-dashoffset: 0; }
        }

        .popover .stagger-1 { animation: bmStaggerIn 180ms 30ms cubic-bezier(0.2, 0, 0, 1) both; }
        .popover .stagger-2 { animation: bmStaggerIn 180ms 70ms cubic-bezier(0.2, 0, 0, 1) both; }
        .popover .stagger-3 { animation: bmStaggerIn 180ms 110ms cubic-bezier(0.2, 0, 0, 1) both; }

        .pop-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 11px;
        }
        .pop-title {
          font-size: 13.5px;
          font-weight: 600;
          letter-spacing: -0.01em;
          color: #ffffff;
          margin: 0;
        }
        .pop-close {
          width: 26px;
          height: 26px;
          border-radius: 7px;
          border: 1px solid transparent;
          background: transparent;
          color: #a1a8b5;
          display: grid;
          place-items: center;
          cursor: pointer;
          transition: background-color 140ms ease, color 140ms ease;
        }
        .pop-close:hover { background: rgba(255, 255, 255, 0.09); color: #ffffff; }
        .pop-close:focus-visible { outline: 2px solid #ffffff; outline-offset: 1px; }

        /* Scope Switcher */
        .scope-tabs {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 3px;
          padding: 3px;
          border-radius: 9px;
          background: #101216;
          border: 1px solid rgba(255, 255, 255, 0.08);
          margin-bottom: 10px;
        }
        .scope-btn {
          height: 28px;
          border: 0;
          border-radius: 6px;
          background: transparent;
          color: #a1a8b5;
          font-family: inherit;
          font-size: 12px;
          font-weight: 500;
          cursor: pointer;
          transition: background-color 150ms ease, color 150ms ease;
        }
        .scope-btn:hover { color: #e5e7eb; }
        .scope-btn.active { background: #262932; color: #ffffff; }
        .scope-btn:focus-visible { outline: 2px solid #ffffff; outline-offset: -1px; }

        /* Relevant Music / Playlist Preview Card */
        .media-card {
          display: flex;
          align-items: center;
          gap: 11px;
          padding: 9px;
          border-radius: 10px;
          background: #20232a;
          border: 1px solid rgba(255, 255, 255, 0.08);
          margin-bottom: 12px;
          min-width: 0;
        }
        .media-card.swap { animation: bmMediaSwap 160ms cubic-bezier(0.2, 0, 0, 1) both; }
        .media-art-wrap {
          position: relative;
          width: 52px;
          height: 52px;
          border-radius: 7px;
          overflow: hidden;
          background: #101216;
          border: 1px solid rgba(255, 255, 255, 0.08);
          flex-shrink: 0;
          display: grid;
          place-items: center;
          color: #8b93a3;
        }
        .media-art {
          width: 100%;
          height: 100%;
          object-fit: cover;
          display: none;
        }
        .media-meta { min-width: 0; flex: 1; }
        .media-source {
          display: inline-block;
          font-size: 10.5px;
          font-weight: 600;
          color: #b4bac7;
          letter-spacing: 0.02em;
          margin-bottom: 2px;
        }
        .media-title {
          font-size: 13px;
          font-weight: 600;
          color: #ffffff;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .media-sub {
          font-size: 11.5px;
          color: #a1a8b5;
          line-height: 1.35;
          display: -webkit-box;
          -webkit-line-clamp: 2;
          -webkit-box-orient: vertical;
          overflow: hidden;
          margin-top: 2px;
        }

        /* Format Pills */
        .field-label {
          font-size: 11px;
          font-weight: 600;
          color: #9ca3af;
          text-transform: uppercase;
          letter-spacing: 0.05em;
          margin: 0 0 6px;
        }
        .format-row {
          display: flex;
          flex-wrap: wrap;
          gap: 5px;
          margin-bottom: 10px;
        }
        .chip-btn {
          height: 29px;
          padding: 0 11px;
          border-radius: 7px;
          border: 1px solid rgba(255, 255, 255, 0.11);
          background: #101216;
          color: #cbd2de;
          font-family: inherit;
          font-size: 11.5px;
          font-weight: 500;
          cursor: pointer;
          transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
        }
        .chip-btn:hover { background: #23262f; color: #ffffff; border-color: rgba(255, 255, 255, 0.22); }
        .chip-btn.active {
          background: #ffffff;
          color: #111317;
          border-color: #ffffff;
          font-weight: 600;
        }
        .chip-btn:focus-visible { outline: 2px solid #ffffff; outline-offset: 2px; }

        .bitrate-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          margin-bottom: 12px;
        }
        .bitrate-label {
          font-size: 11px;
          font-weight: 600;
          color: #cbd5e1;
          text-transform: uppercase;
          letter-spacing: 0.05em;
        }
        .bitrate-pills { display: inline-flex; gap: 4px; }
        .br-btn {
          height: 24px;
          padding: 0 8px;
          border-radius: 6px;
          border: 1px solid rgba(255, 255, 255, 0.11);
          background: #101216;
          color: #cbd2de;
          font-family: inherit;
          font-size: 11px;
          font-variant-numeric: tabular-nums;
          cursor: pointer;
        }
        .br-btn.active {
          background: #ffffff;
          color: #111317;
          border-color: #ffffff;
          font-weight: 600;
        }

        /* Primary White Material CTA */
        .cta-btn {
          width: 100%;
          height: 36px;
          border: 0;
          border-radius: 8px;
          background: #ffffff;
          color: #111317;
          font-family: inherit;
          font-size: 12.5px;
          font-weight: 600;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 7px;
          cursor: pointer;
          transition: background-color 140ms ease, transform 140ms ease, opacity 140ms ease;
        }
        .cta-btn:hover { background: #e6e8ec; }
        .cta-btn:active { transform: scale(0.985); }
        .cta-btn.is-idle { opacity: 0.72; }
        .cta-btn:disabled { opacity: 0.55; cursor: not-allowed; }
        .cta-btn:focus-visible { outline: 2px solid #ffffff; outline-offset: 2px; }

        /* Live Progress Panel */
        .transfer-box {
          margin-top: 2px;
          padding: 11px;
          border-radius: 10px;
          background: #20232a;
          border: 1px solid rgba(255, 255, 255, 0.09);
        }
        .transfer-top {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          margin-bottom: 7px;
        }
        .transfer-status {
          font-size: 12px;
          font-weight: 500;
          color: #ffffff;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .transfer-pct {
          font-size: 12px;
          font-weight: 600;
          color: #ffffff;
          font-variant-numeric: tabular-nums;
          flex-shrink: 0;
        }
        .bar-track {
          height: 4px;
          border-radius: 999px;
          background: rgba(255, 255, 255, 0.12);
          overflow: hidden;
        }
        .bar-fill {
          position: relative;
          height: 100%;
          width: 0%;
          border-radius: 999px;
          background: #ffffff;
          overflow: hidden;
          transition: width 180ms cubic-bezier(0.2, 0, 0, 1);
        }
        .bar-fill::after {
          content: '';
          position: absolute;
          inset: 0;
          background: linear-gradient(90deg, transparent, rgba(17, 19, 23, 0.25), transparent);
          transform: translateX(-100%);
          animation: bmBarShimmer 1.3s ease-in-out infinite;
        }
        .float-anchor:not(.is-downloading) .bar-fill::after {
          animation: none;
          opacity: 0;
        }
        @keyframes bmBarShimmer {
          0% { transform: translateX(-100%); }
          100% { transform: translateX(100%); }
        }
        .transfer-actions {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-top: 9px;
          gap: 8px;
        }
        .transfer-sub {
          font-size: 11px;
          color: #a1a8b5;
          font-variant-numeric: tabular-nums;
        }
        .link-btn {
          height: 27px;
          padding: 0 11px;
          border-radius: 6px;
          border: 1px solid rgba(255, 255, 255, 0.16);
          background: #16181d;
          color: #ffffff;
          font-family: inherit;
          font-size: 11.5px;
          font-weight: 500;
          cursor: pointer;
          transition: background-color 140ms ease, border-color 140ms ease;
        }
        .link-btn:hover { background: #292d36; }
        .link-btn.primary {
          background: #ffffff;
          color: #111317;
          border-color: #ffffff;
          font-weight: 600;
        }
        .link-btn.primary:hover { background: #e5e7eb; border-color: #e5e7eb; }
        .link-btn.danger { color: #fca5a5; border-color: rgba(248, 113, 113, 0.35); }
        .link-btn.danger:hover { background: rgba(248, 113, 113, 0.14); }

        .check-path {
          stroke-dasharray: 24;
          stroke-dashoffset: 0;
          animation: bmCheckDraw 260ms ease both;
        }
        .err-msg {
          margin: 9px 0 0;
          padding: 7px 9px;
          border-radius: 7px;
          background: rgba(248, 113, 113, 0.12);
          border: 1px solid rgba(248, 113, 113, 0.32);
          font-size: 11.5px;
          color: #fecaca;
          overflow-wrap: anywhere;
        }

        @media (prefers-reduced-motion: reduce) {
          .fab, .fab-label, .fab-icon, .fab-ring, .fab-fx-ripple, .fab-sparks, .fab-count-badge,
          .popover, .popover .stagger-1, .popover .stagger-2, .popover .stagger-3,
          .media-card.swap, .bar-fill, .bar-fill::after, .check-path {
            animation: none !important;
            transition: none !important;
          }
        }

        .manual-url-wrap {
          margin-bottom: 10px;
        }
        .manual-url-input {
          width: 100%;
          height: 32px;
          padding: 0 10px;
          border-radius: 7px;
          border: 1px solid rgba(255, 255, 255, 0.14);
          background: #101216;
          color: #f5f7fa;
          font-family: inherit;
          font-size: 12px;
          outline: none;
          transition: border-color 140ms ease;
        }
        .manual-url-input::placeholder { color: #7c8496; }
        .manual-url-input:focus { border-color: rgba(255, 255, 255, 0.48); }`;
    shadow.appendChild(styleEl);

    const fabProg = svgEl('circle', { class: 'prog', id: 'fab-prog', cx: '24', cy: '24', r: '18' });
    const fabIcon = svgEl('svg', {
      class: 'fab-icon', id: 'fab-icon', viewBox: '0 0 24 24', fill: 'none',
      stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round',
      'stroke-linejoin': 'round', 'aria-hidden': 'true',
    });
    setDownloadIcon(fabIcon);
    const fabLabel = el('span', { class: 'fab-label', id: 'fab-label', text: 'Download' });
    const fabBadge = el('span', { class: 'fab-count-badge', id: 'fab-count-badge', hidden: true, text: '0' });
    const fabRipple = el('span', { class: 'fab-fx-ripple', 'aria-hidden': 'true' });
    const fabSparks = svgEl('svg', { class: 'fab-sparks', viewBox: '0 0 72 72', 'aria-hidden': 'true' }, [
      svgEl('line', { x1: '36', y1: '4', x2: '36', y2: '11' }),
      svgEl('line', { x1: '60', y1: '12', x2: '55', y2: '17' }),
      svgEl('line', { x1: '68', y1: '36', x2: '61', y2: '36' }),
      svgEl('line', { x1: '60', y1: '60', x2: '55', y2: '55' }),
      svgEl('line', { x1: '12', y1: '60', x2: '17', y2: '55' }),
      svgEl('line', { x1: '4', y1: '36', x2: '11', y2: '36' }),
      svgEl('line', { x1: '12', y1: '12', x2: '17', y2: '17' }),
    ]);
    const fab = el('button', {
      class: 'fab', id: 'fab', type: 'button',
      'aria-label': 'Download current music', 'aria-haspopup': 'dialog', 'aria-expanded': 'false',
    }, [
      fabRipple,
      fabSparks,
      svgEl('svg', { class: 'fab-ring', viewBox: '0 0 48 48', 'aria-hidden': 'true' }, [
        svgEl('circle', { class: 'track', cx: '24', cy: '24', r: '18' }),
        fabProg,
      ]),
      fabIcon,
      fabLabel,
      fabBadge,
    ]);
    const anchor = el('div', { class: 'float-anchor', id: 'anchor', hidden: true }, [fab]);

    const popClose = el('button', {
      class: 'pop-close', id: 'pop-close', type: 'button', 'aria-label': 'Close download popup',
    }, [
      svgEl('svg', {
        width: '14', height: '14', viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', 'stroke-width': '2.2', 'stroke-linecap': 'round',
      }, [svgEl('path', { d: 'M18 6 6 18M6 6l12 12' })]),
    ]);

    const scopeTrackBtn = el('button', { type: 'button', class: 'scope-btn active', id: 'scope-track', dataset: { scope: 'track' }, text: 'Current Track' });
    const scopeColBtn = el('button', { type: 'button', class: 'scope-btn', id: 'scope-collection', dataset: { scope: 'collection' }, text: 'Playlist / Album' });
    const scopeTabs = el('div', { class: 'scope-tabs stagger-1', id: 'scope-tabs', hidden: true }, [scopeTrackBtn, scopeColBtn]);

    const mediaArt = el('img', { class: 'media-art', id: 'media-art', alt: '', hidden: true });
    const mediaArtFallback = svgEl('svg', {
      id: 'media-art-fallback', width: '22', height: '22', viewBox: '0 0 24 24', fill: 'none',
      stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round',
      'stroke-linejoin': 'round', 'aria-hidden': 'true',
    }, [
      svgEl('path', { d: 'M9 18V5l12-2v13' }),
      svgEl('circle', { cx: '6', cy: '18', r: '3' }),
      svgEl('circle', { cx: '18', cy: '16', r: '3' }),
    ]);
    const mediaSource = el('span', { class: 'media-source', id: 'media-source', text: provider === 'spotify' ? 'Spotify' : 'YouTube Music' });
    const mediaTitle = el('div', { class: 'media-title', id: 'media-title', text: 'Ready to Download' });
    const mediaSub = el('div', { class: 'media-sub', id: 'media-sub', text: 'Play a song or paste a link below' });
    const mediaCard = el('div', { class: 'media-card stagger-1', id: 'media-card' }, [
      el('div', { class: 'media-art-wrap' }, [mediaArt, mediaArtFallback]),
      el('div', { class: 'media-meta' }, [mediaSource, mediaTitle, mediaSub]),
    ]);

    const manualUrlInput = el('input', {
      class: 'manual-url-input', id: 'manual-url-input', type: 'url',
      placeholder: 'Paste YouTube Music or Spotify URL…', autocomplete: 'off', spellcheck: 'false',
    });
    const manualUrlWrap = el('div', { class: 'manual-url-wrap', id: 'manual-url-wrap', hidden: true }, [manualUrlInput]);

    const fmtMp3 = el('button', { type: 'button', class: 'chip-btn active', dataset: { fmt: 'audio-mp3' }, text: 'MP3' });
    const fmtM4a = el('button', { type: 'button', class: 'chip-btn', dataset: { fmt: 'audio-m4a' }, text: 'M4A' });
    const fmtFlac = el('button', { type: 'button', class: 'chip-btn', dataset: { fmt: 'audio-flac' }, text: 'FLAC' });
    const fmtVideo = el('button', { type: 'button', class: 'chip-btn', id: 'fmt-video', dataset: { fmt: 'video-mp4' }, text: 'MP4' });
    const formatRow = el('div', { class: 'format-row', id: 'format-row' }, [fmtMp3, fmtM4a, fmtFlac, fmtVideo]);

    const br320 = el('button', { type: 'button', class: 'br-btn active', dataset: { br: '320' }, text: '320k' });
    const br256 = el('button', { type: 'button', class: 'br-btn', dataset: { br: '256' }, text: '256k' });
    const br192 = el('button', { type: 'button', class: 'br-btn', dataset: { br: '192' }, text: '192k' });
    const bitrateRow = el('div', { class: 'bitrate-row', id: 'bitrate-row' }, [
      el('span', { class: 'bitrate-label', text: 'Quality' }),
      el('div', { class: 'bitrate-pills' }, [br320, br256, br192]),
    ]);

    const btnStartLabel = el('span', { id: 'btn-start-label', text: 'Download Track' });
    const btnStart = el('button', { type: 'button', class: 'cta-btn stagger-3', id: 'btn-start' }, [
      svgEl('svg', {
        width: '14', height: '14', viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', 'stroke-width': '2.2', 'stroke-linecap': 'round',
        'stroke-linejoin': 'round', 'aria-hidden': 'true',
      }, [
        svgEl('path', { d: 'M12 3v12' }),
        svgEl('path', { d: 'm7 10 5 5 5-5' }),
        svgEl('path', { d: 'M4 19h16' }),
      ]),
      btnStartLabel,
    ]);
    const configPanel = el('div', { id: 'config-panel', class: 'stagger-2' }, [
      manualUrlWrap,
      el('p', { class: 'field-label', text: 'Format' }),
      formatRow,
      bitrateRow,
      btnStart,
    ]);

    const transferStatus = el('span', { class: 'transfer-status', id: 'transfer-status', text: 'Starting download…' });
    const transferPct = el('span', { class: 'transfer-pct', id: 'transfer-pct', text: '0%' });
    const barFill = el('div', { class: 'bar-fill', id: 'bar-fill' });
    const transferSub = el('span', { class: 'transfer-sub', id: 'transfer-sub', text: 'Preparing stream…' });
    const btnCancel = el('button', { type: 'button', class: 'link-btn danger', id: 'btn-cancel', text: 'Cancel' });
    const btnAnother = el('button', { type: 'button', class: 'link-btn', id: 'btn-another', text: 'Add More', hidden: true });
    const btnOpenLib = el('button', { type: 'button', class: 'link-btn primary', id: 'btn-open-lib', text: 'Downloads', hidden: true });
    const transferActionsRight = el('div', { style: 'display:inline-flex;gap:6px;align-items:center;' }, [btnCancel, btnAnother, btnOpenLib]);
    const transferBox = el('div', { class: 'transfer-box', id: 'transfer-box', hidden: true }, [
      el('div', { class: 'transfer-top' }, [transferStatus, transferPct]),
      el('div', { class: 'bar-track' }, [barFill]),
      el('div', { class: 'transfer-actions' }, [transferSub, transferActionsRight]),
    ]);

    const errMsg = el('p', { class: 'err-msg', id: 'err-msg', hidden: true });
    const popover = el('section', {
      class: 'popover', id: 'popover', role: 'dialog',
      'aria-label': 'Download audio or playlist', hidden: true,
    }, [
      el('div', { class: 'pop-head' }, [
        el('h2', { class: 'pop-title', id: 'pop-heading', text: 'Download' }),
        popClose,
      ]),
      scopeTabs,
      mediaCard,
      configPanel,
      transferBox,
      errMsg,
    ]);

    shadow.appendChild(anchor);
    shadow.appendChild(popover);
    document.documentElement.appendChild(hostEl);

    if (provider === 'spotify') {
      fmtVideo.hidden = true;
    }

    const POS_KEY = 'brave-music-float-pos-v2';
    let pos = { right: 20, bottom: 96 };
    try {
      const saved = JSON.parse(localStorage.getItem(POS_KEY) || 'null');
      if (saved && Number.isFinite(saved.right) && Number.isFinite(saved.bottom)) {
        pos = saved;
      }
    } catch (_) {}

    let isOpen = false;
    let activeScope = 'track';
    let selectedFmt = 'audio-mp3';
    let selectedBitrate = 320;
    let currentCtx = { track: null, collection: null };
    let activeDownloadId = null;
    let activeRequestId = 0;
    let isDownloading = false;
    let queueBadgeCount = 0;
    let dragState = null;
    let suppressNextClick = false;
    let fxTimer = null;

    function triggerFabEffect(kind) {
      fab.classList.remove('fx-start', 'fx-complete');
      void fab.offsetWidth;
      fab.classList.add(kind === 'complete' ? 'fx-complete' : 'fx-start');
      if (fxTimer) clearTimeout(fxTimer);
      fxTimer = setTimeout(() => {
        fab.classList.remove('fx-start', 'fx-complete');
        fxTimer = null;
      }, 720);
    }

    function updateBadgeCount(nextCount) {
      const n = Math.max(0, Math.round(Number(nextCount) || 0));
      const increased = n > queueBadgeCount;
      queueBadgeCount = n;
      if (n > 0) {
        fabBadge.textContent = String(n);
        fabBadge.hidden = false;
        btnOpenLib.textContent = `Downloads (${n})`;
        if (increased) {
          fabBadge.classList.remove('badge-pop');
          void fabBadge.offsetWidth;
          fabBadge.classList.add('badge-pop');
        }
        if (!isDownloading) {
          fabLabel.textContent = `Downloads (${n})`;
        }
      } else {
        fabBadge.hidden = true;
        fabBadge.textContent = '0';
        btnOpenLib.textContent = 'Downloads';
        if (!isDownloading) {
          fabLabel.textContent = 'Download';
        }
      }
    }

    window.__braveFloatQueueState = (info) => {
      if (!info || typeof info !== 'object') return;
      const total = Math.max(0, Number(info.badgeCount ?? ((info.activeCount || 0) + (info.addedCount || 0))) || 0);
      updateBadgeCount(total);
    };

    function updateCtaIdleState() {
      const isCol = activeScope === 'collection' && Boolean(currentCtx.collection);
      const target = isCol ? currentCtx.collection : currentCtx.track;
      const typed = cleanText(manualUrlInput.value || '', 500);
      const validTyped = Boolean(canonicalizeAnySupportedUrl(typed));
      btnStart.classList.toggle('is-idle', !target?.url && !validTyped);
    }

    function clampPosition() {
      const maxR = Math.max(8, window.innerWidth - 52);
      const maxB = Math.max(8, window.innerHeight - 52);
      pos.right = Math.max(8, Math.min(maxR, pos.right));
      pos.bottom = Math.max(8, Math.min(maxB, pos.bottom));
      anchor.style.right = `${Math.round(pos.right)}px`;
      anchor.style.bottom = `${Math.round(pos.bottom)}px`;
    }

    function placePopover() {
      if (popover.hidden) return;
      const rect = anchor.getBoundingClientRect();
      const pw = Math.min(324, window.innerWidth - 24);
      const ph = popover.offsetHeight || 280;
      const left = Math.max(12, Math.min(window.innerWidth - pw - 12, rect.right - pw));
      const spaceAbove = rect.top - 16;
      const top = spaceAbove >= Math.min(ph, 240)
        ? Math.max(12, rect.top - ph - 10)
        : Math.min(window.innerHeight - ph - 12, rect.bottom + 10);
      popover.style.left = `${Math.round(left)}px`;
      popover.style.top = `${Math.round(top)}px`;
      popover.style.transformOrigin = top < rect.top ? 'bottom right' : 'top right';
    }

    function setRingProgress(pct) {
      const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
      fabProg.style.strokeDashoffset = String(CIRCUMFERENCE * (1 - clamped / 100));
    }

    function renderMediaCard(animateSwap = false) {
      const item = activeScope === 'collection' ? currentCtx.collection : currentCtx.track;
      const fallbackItem = item || currentCtx.track || currentCtx.collection;

      if (animateSwap) {
        mediaCard.classList.remove('swap');
        void mediaCard.offsetWidth;
        mediaCard.classList.add('swap');
      }

      if (!fallbackItem) {
        mediaSource.textContent = provider === 'spotify' ? 'Spotify' : 'YouTube Music';
        mediaTitle.textContent = 'Ready to Download';
        mediaSub.textContent = 'Play or open a song/playlist, or paste a link below';
        btnStartLabel.textContent = 'Download Link';
        mediaArt.hidden = true;
        mediaArt.style.display = 'none';
        mediaArtFallback.hidden = false;
        mediaArtFallback.style.display = '';
        manualUrlWrap.hidden = false;
        updateCtaIdleState();
        return;
      }

      manualUrlWrap.hidden = true;
      const isCol = activeScope === 'collection' && Boolean(currentCtx.collection);
      mediaSource.textContent = (provider === 'spotify' ? 'Spotify' : 'YouTube Music') + (isCol ? ' · Playlist' : ' · Track');
      mediaTitle.textContent = fallbackItem.title || (isCol ? 'Playlist' : 'Current Track');
      mediaSub.textContent = fallbackItem.artist || (provider === 'spotify' ? 'Spotify' : 'YouTube Music');
      btnStartLabel.textContent = isCol ? 'Download Playlist' : 'Download Track';

      if (fallbackItem.thumbnail) {
        mediaArt.src = fallbackItem.thumbnail;
        mediaArt.hidden = false;
        mediaArt.style.display = 'block';
        mediaArtFallback.hidden = true;
        mediaArtFallback.style.display = 'none';
        mediaArt.onerror = () => {
          mediaArt.hidden = true;
          mediaArt.style.display = 'none';
          mediaArtFallback.hidden = false;
          mediaArtFallback.style.display = '';
        };
      } else {
        mediaArt.hidden = true;
        mediaArt.style.display = 'none';
        mediaArtFallback.hidden = false;
        mediaArtFallback.style.display = '';
      }
      updateCtaIdleState();
    }

    function openPopover(prefillScope = null) {
      currentCtx = getDownloadContext();
      const hasBoth = Boolean(currentCtx.track && currentCtx.collection);
      scopeTabs.hidden = !hasBoth;
      if (prefillScope === 'collection' && currentCtx.collection) {
        activeScope = 'collection';
      } else if (prefillScope === 'track' && currentCtx.track) {
        activeScope = 'track';
      } else if (currentCtx.track) {
        activeScope = 'track';
      } else {
        activeScope = 'collection';
      }

      scopeTrackBtn.classList.toggle('active', activeScope === 'track');
      scopeColBtn.classList.toggle('active', activeScope === 'collection');
      errMsg.hidden = true;
      renderMediaCard(false);

      if (isDownloading) {
        configPanel.hidden = true;
        transferBox.hidden = false;
        btnCancel.hidden = false;
        btnAnother.hidden = true;
        btnOpenLib.hidden = true;
      } else {
        configPanel.hidden = false;
        transferBox.hidden = true;
        btnCancel.hidden = false;
        btnAnother.hidden = true;
        btnOpenLib.hidden = true;
      }

      isOpen = true;
      anchor.classList.add('is-open');
      fab.setAttribute('aria-expanded', 'true');
      popover.hidden = false;
      clampPosition();
      requestAnimationFrame(placePopover);
    }

    function closePopover(restoreFocus = false) {
      isOpen = false;
      popover.hidden = true;
      anchor.classList.remove('is-open');
      fab.setAttribute('aria-expanded', 'false');
      if (restoreFocus && !anchor.hidden) fab.focus();
    }

    fab.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      dragState = {
        id: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startRight: pos.right,
        startBottom: pos.bottom,
        moved: false,
      };
      fab.setPointerCapture(e.pointerId);
    });
    fab.addEventListener('pointermove', (e) => {
      if (!dragState || e.pointerId !== dragState.id) return;
      const dx = e.clientX - dragState.startX;
      const dy = e.clientY - dragState.startY;
      if (!dragState.moved && Math.hypot(dx, dy) >= 6) {
        dragState.moved = true;
        fab.classList.add('is-dragging');
      }
      if (dragState.moved) {
        pos.right = dragState.startRight - dx;
        pos.bottom = dragState.startBottom - dy;
        clampPosition();
        placePopover();
      }
    });
    const endDrag = (e) => {
      if (!dragState || e.pointerId !== dragState.id) return;
      const didMove = dragState.moved;
      dragState = null;
      fab.classList.remove('is-dragging');
      if (didMove) {
        suppressNextClick = true;
        try { localStorage.setItem(POS_KEY, JSON.stringify(pos)); } catch (_) {}
      }
    };
    fab.addEventListener('pointerup', endDrag);
    fab.addEventListener('pointercancel', endDrag);

    fab.addEventListener('click', () => {
      if (suppressNextClick) {
        suppressNextClick = false;
        return;
      }
      if (isOpen) closePopover(false);
      else openPopover();
    });

    popClose.addEventListener('click', () => closePopover(true));

    shadow.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isOpen) closePopover(true);
    });

    scopeTrackBtn.addEventListener('click', () => {
      if (activeScope === 'track' || !currentCtx.track) return;
      activeScope = 'track';
      scopeTrackBtn.classList.add('active');
      scopeColBtn.classList.remove('active');
      renderMediaCard(true);
    });
    scopeColBtn.addEventListener('click', () => {
      if (activeScope === 'collection' || !currentCtx.collection) return;
      activeScope = 'collection';
      scopeColBtn.classList.add('active');
      scopeTrackBtn.classList.remove('active');
      renderMediaCard(true);
    });

    const chipButtons = [fmtMp3, fmtM4a, fmtFlac, fmtVideo];
    chipButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedFmt = btn.dataset.fmt || 'audio-mp3';
        chipButtons.forEach((b) => b.classList.toggle('active', b === btn));
        bitrateRow.hidden = selectedFmt !== 'audio-mp3';
        requestAnimationFrame(placePopover);
      });
    });

    const brButtons = [br320, br256, br192];
    brButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedBitrate = Number(btn.dataset.br) || 320;
        brButtons.forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    manualUrlInput.addEventListener('input', () => {
      errMsg.hidden = true;
      updateCtaIdleState();
    });

    btnStart.addEventListener('click', () => {
      const isCol = activeScope === 'collection' && Boolean(currentCtx.collection);
      const pasted = cleanText(manualUrlInput.value || '', 500);
      const parsedManual = pasted ? canonicalizeAnySupportedUrl(pasted) : null;
      let target = parsedManual
        ? { url: parsedManual.url, title: parsedManual.isPlaylist ? 'Playlist' : 'Audio Track', artist: '', thumbnail: '', duration: 0, collectionTracks: [] }
        : (isCol ? currentCtx.collection : currentCtx.track);
      let targetIsCol = parsedManual ? parsedManual.isPlaylist : isCol;
      if (!target?.url) {
        errMsg.textContent = 'Play a song/playlist or paste a valid YouTube Music or Spotify URL above.';
        errMsg.hidden = false;
        manualUrlWrap.hidden = false;
        manualUrlInput.focus();
        requestAnimationFrame(placePopover);
        return;
      }

      targetIsCol = targetIsCol || /[?&]list=|\/(playlist|album)\//i.test(target.url);
      errMsg.hidden = true;
      isDownloading = true;
      activeRequestId = Date.now();
      activeDownloadId = null;
      anchor.classList.add('is-downloading');
      triggerFabEffect('start');
      updateBadgeCount(queueBadgeCount + 1);
      setDownloadIcon(fabIcon);
      fabLabel.textContent = 'Downloading…';
      setRingProgress(4);

      configPanel.hidden = true;
      transferBox.hidden = false;
      transferStatus.textContent = target.title || 'Downloading…';
      transferPct.textContent = '4%';
      transferSub.textContent = target.artist || '';
      barFill.style.width = '4%';
      btnCancel.hidden = false;
      btnCancel.disabled = false;
      btnAnother.hidden = true;
      btnOpenLib.hidden = true;
      requestAnimationFrame(placePopover);

      const ok = postBridge({
        type: 'provider_download',
        url: target.url,
        format: selectedFmt,
        audioBitrate: selectedFmt === 'audio-mp3' ? selectedBitrate : null,
        isPlaylist: targetIsCol,
        playlistName: targetIsCol ? (target.title || '') : '',
        trackMetadata: targetIsCol ? null : {
          title: target.title || '',
          artist: target.artist || '',
          duration: target.duration || 0,
          thumbnail: target.thumbnail || '',
        },
        collectionTracks: targetIsCol && Array.isArray(target.collectionTracks) ? target.collectionTracks : [],
        requestId: activeRequestId,
      });

      if (!ok) {
        isDownloading = false;
        anchor.classList.remove('is-downloading');
        updateBadgeCount(Math.max(0, queueBadgeCount - 1));
        configPanel.hidden = false;
        transferBox.hidden = true;
        errMsg.textContent = 'Download bridge unavailable in this view.';
        errMsg.hidden = false;
      }
    });

    btnAnother.addEventListener('click', () => {
      errMsg.hidden = true;
      manualUrlInput.value = '';
      currentCtx = getDownloadContext();
      transferBox.hidden = true;
      configPanel.hidden = false;
      renderMediaCard(true);
      requestAnimationFrame(placePopover);
    });

    btnCancel.addEventListener('click', () => {
      postBridge({ type: 'provider_cancel', downloadId: activeDownloadId || '' });
      isDownloading = false;
      activeDownloadId = null;
      btnCancel.disabled = false;
      anchor.classList.remove('is-downloading');
      updateBadgeCount(Math.max(0, queueBadgeCount - 1));
      setDownloadIcon(fabIcon);
      fabLabel.textContent = queueBadgeCount > 0 ? `Downloads (${queueBadgeCount})` : 'Download';
      configPanel.hidden = false;
      transferBox.hidden = true;
      errMsg.textContent = '';
      errMsg.hidden = true;
      requestAnimationFrame(placePopover);
    });

    btnOpenLib.addEventListener('click', () => {
      postBridge({ type: 'open_downloads_tab' });
      closePopover(false);
    });

    window.__braveFloatProgress = (data) => {
      if (!data || !isDownloading) return;
      const incomingId = data.downloadId || data.download_id || '';
      if (activeDownloadId && incomingId && incomingId !== activeDownloadId) return;
      if (!activeDownloadId && incomingId) {
        if (data.provider && data.provider !== provider) return;
        activeDownloadId = incomingId;
      }
      const pct = Math.max(0, Math.min(100, Math.round(Number(data.percent ?? data.pct ?? 0))));
      setRingProgress(pct);
      barFill.style.width = `${pct}%`;
      transferPct.textContent = (data.itemTotal > 1 && data.itemIndex)
        ? `${pct}% · ${data.itemIndex}/${data.itemTotal}`
        : `${pct}%`;

      if (data.complete) {
        isDownloading = false;
        btnCancel.disabled = false;
        anchor.classList.remove('is-downloading');
        if (data.canceled && !data.trackSaved && !(data.count > 0)) {
          setDownloadIcon(fabIcon);
          fabLabel.textContent = queueBadgeCount > 0 ? `Downloads (${queueBadgeCount})` : 'Download';
          configPanel.hidden = false;
          transferBox.hidden = true;
          errMsg.textContent = '';
          errMsg.hidden = true;
          requestAnimationFrame(placePopover);
          return;
        }
        const failed = (Boolean(data.error) || /failed|error/i.test(String(data.title || ''))) && !data.trackSaved && !(data.count > 0);
        if (failed) {
          setDownloadIcon(fabIcon);
          fabLabel.textContent = queueBadgeCount > 0 ? `Downloads (${queueBadgeCount})` : 'Download';
          configPanel.hidden = false;
          transferBox.hidden = true;
          errMsg.textContent = String(data.status || data.error || 'Download failed.');
          errMsg.hidden = false;
        } else {
          setCheckIcon(fabIcon);
          triggerFabEffect('complete');
          fabLabel.textContent = queueBadgeCount > 0 ? `Saved · ${queueBadgeCount}` : 'Saved';
          transferStatus.textContent = data.status || 'Saved to offline library';
          transferSub.textContent = data.count > 1 ? `${data.count} tracks ready` : 'Ready offline';
          btnCancel.hidden = true;
          btnAnother.hidden = false;
          btnOpenLib.hidden = false;
          setTimeout(() => {
            if (!isDownloading) {
              setDownloadIcon(fabIcon);
              fabLabel.textContent = queueBadgeCount > 0 ? `Downloads (${queueBadgeCount})` : 'Download';
            }
          }, 2600);
        }
        requestAnimationFrame(placePopover);
        return;
      }

      isDownloading = true;
      anchor.classList.add('is-downloading');
      fabLabel.textContent = `${pct}%`;
      transferStatus.textContent = data.title || data.status || 'Downloading…';
      const floatSpeed = (data.speed && /\d+(\.\d+)?\s*(?:k|m|g|t)?i?b\/s/i.test(data.speed)) ? data.speed : '';
      transferSub.textContent = floatSpeed || ((data.itemTotal > 1 && data.itemIndex) ? `Track ${data.itemIndex} of ${data.itemTotal}` : (data.artist || ''));
      if (!popover.hidden) {
        configPanel.hidden = true;
        transferBox.hidden = false;
        btnCancel.hidden = false;
        btnAnother.hidden = true;
        btnOpenLib.hidden = true;
      }
    };

    window.__braveOpenDownloadFloat = (prefill) => {
      if (prefill && prefill.url) {
        window.__braveSetBridgeMeta(prefill);
      }
      const isCol = Boolean(prefill && /\/(playlist|album|artist)\//.test(prefill.url || ''));
      anchor.hidden = false;
      clampPosition();
      openPopover(isCol ? 'collection' : 'track');
    };

    function syncVisibility() {
      if (isAuthOrChallenge() || Boolean(document.fullscreenElement)) {
        anchor.hidden = true;
        if (isOpen) closePopover(false);
        return;
      }
      currentCtx = getDownloadContext();
      if (anchor.hidden) {
        anchor.hidden = false;
        clampPosition();
      }
      if (isOpen && !isDownloading) {
        const hasBoth = Boolean(currentCtx.track && currentCtx.collection);
        scopeTabs.hidden = !hasBoth;
        if (activeScope === 'track' && !currentCtx.track && currentCtx.collection) activeScope = 'collection';
        if (activeScope === 'collection' && !currentCtx.collection && currentCtx.track) activeScope = 'track';
        scopeTrackBtn.classList.toggle('active', activeScope === 'track');
        scopeColBtn.classList.toggle('active', activeScope === 'collection');
      }
    }

    window.addEventListener('resize', () => {
      clampPosition();
      placePopover();
    });

    syncVisibility();
    setInterval(syncVisibility, 900);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  } else {
    mount();
  }
})();
