const { contextBridge, ipcRenderer, webFrame } = require('electron');

contextBridge.exposeInMainWorld('braveMusicProvider', {
  send: (message) => ipcRenderer.sendToHost('brave-music-provider-command', message),
  onResult: (callback) => {
    const handler = (_event, result) => callback(result);
    ipcRenderer.on('brave-music-provider-result', handler);
    return () => ipcRenderer.removeListener('brave-music-provider-result', handler);
  }
});

const loadProviderFonts = async () => {
  try {
    const fonts = await ipcRenderer.invoke('read-provider-fonts');
    if (!Array.isArray(fonts) || !fonts.length || typeof FontFace !== 'function') return;
    const loaded = [];
    for (const f of fonts) {
      if (!f?.base64 || !f?.family) continue;
      const bin = atob(f.base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      const face = new FontFace(f.family, bytes.buffer, { weight: f.weight || '400', style: 'normal' });
      const ready = await face.load();
      document.fonts.add(ready);
      loaded.push(ready);
    }
    return loaded;
  } catch (_) {}
};

const installOverlay = async () => {
  try {
    const [, overlaySource] = await Promise.all([
      loadProviderFonts(),
      ipcRenderer.invoke('read-provider-overlay-source')
    ]);
    if (typeof overlaySource !== 'string' || !overlaySource) return;
    await webFrame.executeJavaScript(overlaySource);
  } catch (error) {
    console.warn('[Brave Music] Download control could not load:', error.message);
  }
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', installOverlay, { once: true });
} else {
  installOverlay();
}
