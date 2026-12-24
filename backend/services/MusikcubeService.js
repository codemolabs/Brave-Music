class MusikcubeService {
  start() {
    return {
      success: true,
      disabled: true,
      running: false,
      reason: 'Bundled musikcubed daemon is disabled; offline playback uses localhost-only StreamServer.'
    };
  }

  isRunning() {
    return false;
  }

  stop() {
    return { success: true, stopped: false, disabled: true };
  }

  getStatus() {
    return {
      available: false,
      running: false,
      disabled: true,
      binPath: null,
      streamingPort: null,
      controlPort: null
    };
  }
}

module.exports = new MusikcubeService();
