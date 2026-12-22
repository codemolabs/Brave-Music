const downloadService = require('../services/DownloadService');

class DownloadController {
  async startDownload(event, { url, isPlaylist, playlistName, format, audioBitrate, trackMetadata, collectionTracks }, appWindow) {
    if (!url || typeof url !== 'string' || !url.trim()) {
      return { success: false, error: 'Valid URL is required' };
    }

    const senderWebContents = event.sender;
    const safeCollectionTracks = Array.isArray(collectionTracks)
      ? collectionTracks.slice(0, 500).map((t) => this.normalizeTrackMetadata(t)).filter(Boolean)
      : [];

    return downloadService.startDownload({
      url: url.trim(),
      isPlaylist: Boolean(isPlaylist),
      playlistName: playlistName ? String(playlistName).trim() : '',
      format: format || 'audio-mp3',
      audioBitrate,
      trackMetadata: this.normalizeTrackMetadata(trackMetadata),
      collectionTracks: safeCollectionTracks,
      onProgress: (progressData) => {
        if (!senderWebContents.isDestroyed()) {
          senderWebContents.send('download-progress', progressData);
          if (progressData.trackSaved || progressData.playlistCreated) {
            senderWebContents.send('library-updated', {
              track: progressData.trackSaved || null,
              playlist: progressData.playlist || progressData.playlistCreated || null
            });
          }
        }
        if (appWindow && !appWindow.isDestroyed() && appWindow.webContents !== senderWebContents) {
          appWindow.webContents.send('download-progress', progressData);
          if (progressData.trackSaved || progressData.playlistCreated) {
            appWindow.webContents.send('library-updated', {
              track: progressData.trackSaved || null,
              playlist: progressData.playlist || progressData.playlistCreated || null
            });
          }
        }
      }
    });
  }

  normalizeTrackMetadata(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const title = typeof value.title === 'string' ? value.title.trim().slice(0, 300) : '';
    const artist = typeof value.artist === 'string' ? value.artist.trim().slice(0, 300) : '';
    const duration = Number(value.duration);
    if (!title) return null;
    return {
      title,
      artist,
      duration: Number.isFinite(duration) && duration > 0 && duration <= 86400 ? Math.round(duration) : 0
    };
  }

  async getProviderFormats(_event, { url, provider } = {}) {
    const raw = String(url || '').trim();
    let parsed;
    try { parsed = new URL(raw); } catch { return { formats: [] }; }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return { formats: [] };
    if (provider === 'spotify') {
      if (parsed.hostname !== 'open.spotify.com' || !/^\/(?:intl-[a-z-]+\/)?track\/[A-Za-z0-9]+\/?$/.test(parsed.pathname)) return { formats: [] };
    } else if (provider === 'youtube') {
      if (!['music.youtube.com', 'www.youtube.com', 'youtube.com'].includes(parsed.hostname)
          || parsed.pathname !== '/watch' || !/^[\w-]{11}$/.test(parsed.searchParams.get('v') || '')) return { formats: [] };
    } else {
      return { formats: [] };
    }
    return { formats: await downloadService.getProviderFormats(raw) };
  }

  cancelDownload(event, downloadId) {
    if (!downloadId) return { success: false, error: 'downloadId is required' };
    return downloadService.cancelDownload(downloadId);
  }
}

module.exports = new DownloadController();
