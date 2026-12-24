// Only import Electron when running inside an Electron runtime so Node CLI/CI tests
// never trigger node_modules/electron's runtime download fallback.
module.exports = function getElectron() {
  if (!process.versions || !process.versions.electron) {
    return null;
  }
  try {
    return require('electron');
  } catch (_) {
    return null;
  }
};
