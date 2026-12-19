const { contextBridge, ipcRenderer, webFrame } = require('electron');

contextBridge.exposeInMainWorld('braveMusicProvider', {
  send: (message) => ipcRenderer.sendToHost('brave-music-provider-command', message),
  onResult: (callback) => {
    const handler = (_event, result) => callback(result);
    ipcRenderer.on('brave-music-provider-result', handler);
    return () => ipcRenderer.removeListener('brave-music-provider-result', handler);
  }
});

const installOverlay = async () => {
  try {
    const overlaySource = await ipcRenderer.invoke('read-provider-overlay-source');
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
