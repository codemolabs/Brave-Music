const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');

const getElectron = require('../config/electronBridge');
const electronMod = getElectron();
const electronSafeStorage = electronMod?.safeStorage || null;
const electronApp = electronMod?.app || null;

const VAULT_MARKER = '__braveVault';
const VAULT_VERSION = 1;

function resolveDefaultUserDataPath() {
  if (electronApp && typeof electronApp.getPath === 'function') {
    try {
      return electronApp.getPath('userData');
    } catch (_) {}
  }
  return path.join(process.env.HOME || os.homedir(), '.config', 'brave-music');
}

class SecretVault {
  constructor(options = {}) {
    this.userDataPath = options.userDataPath || resolveDefaultUserDataPath();
    this.keyFilePath = options.keyFilePath || path.join(this.userDataPath, '.vault.key');
    this.safeStorage = options.safeStorage !== undefined ? options.safeStorage : electronSafeStorage;
  }

  _ensureDir(dirPath) {
    fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  }

  _canUseSafeStorage() {
    try {
      return Boolean(
        this.safeStorage &&
        typeof this.safeStorage.isEncryptionAvailable === 'function' &&
        this.safeStorage.isEncryptionAvailable()
      );
    } catch (_) {
      return false;
    }
  }

  _getOrCreateRandomKey() {
    this._ensureDir(path.dirname(this.keyFilePath));
    if (fs.existsSync(this.keyFilePath)) {
      const hex = fs.readFileSync(this.keyFilePath, 'utf8').trim();
      const buf = Buffer.from(hex, 'hex');
      if (buf.length === 32) {
        try { fs.chmodSync(this.keyFilePath, 0o600); } catch (_) {}
        return buf;
      }
    }

    const generated = crypto.randomBytes(32);
    const encoded = generated.toString('hex');
    try {
      fs.writeFileSync(this.keyFilePath, encoded, { flag: 'wx', mode: 0o600 });
      return generated;
    } catch (err) {
      if (err && err.code === 'EEXIST') {
        const existingHex = fs.readFileSync(this.keyFilePath, 'utf8').trim();
        const existingBuf = Buffer.from(existingHex, 'hex');
        if (existingBuf.length === 32) return existingBuf;
      }
      fs.writeFileSync(this.keyFilePath, encoded, { mode: 0o600 });
      return generated;
    }
  }

  // Read-only legacy migration helper for existing auth_vault.enc encrypted prior to 1.0.39-r
  _getLegacyMachineKey() {
    let machineId = '';
    try { machineId = fs.readFileSync('/etc/machine-id', 'utf8').trim(); } catch (_) {}
    if (!machineId) {
      try { machineId = fs.readFileSync('/var/lib/dbus/machine-id', 'utf8').trim(); } catch (_) {}
    }
    const seed = machineId || `${os.hostname()}-${os.userInfo().username}`;
    return crypto.createHash('sha256').update(`${seed}-brave-music-key-2026`).digest();
  }

  _encryptWithKey(plainText, key) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    let data = cipher.update(plainText, 'utf8', 'base64');
    data += cipher.final('base64');
    const tag = cipher.getAuthTag();
    return {
      [VAULT_MARKER]: VAULT_VERSION,
      mode: 'aes-256-gcm',
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      data
    };
  }

  _decryptWithKey(obj, key) {
    const iv = Buffer.from(obj.iv, 'base64');
    const tag = Buffer.from(obj.tag, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    let plain = decipher.update(obj.data, 'base64', 'utf8');
    plain += decipher.final('utf8');
    return plain;
  }

  encryptString(plainText) {
    if (this._canUseSafeStorage()) {
      try {
        const buf = this.safeStorage.encryptString(plainText);
        return {
          [VAULT_MARKER]: VAULT_VERSION,
          mode: 'safeStorage',
          data: buf.toString('base64')
        };
      } catch (err) {
        console.warn('[SecretVault] safeStorage encrypt fallback:', err.message);
      }
    }
    return this._encryptWithKey(plainText, this._getOrCreateRandomKey());
  }

  decryptObject(obj, { allowLegacyMachineId = true } = {}) {
    if (!obj || typeof obj !== 'object' || !obj.data) {
      return { plainText: null, migratedLegacy: false };
    }

    if (obj.mode === 'safeStorage') {
      if (!this.safeStorage || typeof this.safeStorage.decryptString !== 'function') {
        return { plainText: null, migratedLegacy: false };
      }
      try {
        const buf = Buffer.from(obj.data, 'base64');
        return { plainText: this.safeStorage.decryptString(buf), migratedLegacy: false };
      } catch (_) {
        return { plainText: null, migratedLegacy: false };
      }
    }

    if (obj.mode === 'aes-256-gcm' && obj.iv && obj.tag) {
      if (obj[VAULT_MARKER] === VAULT_VERSION && fs.existsSync(this.keyFilePath)) {
        try {
          const key = this._getOrCreateRandomKey();
          return { plainText: this._decryptWithKey(obj, key), migratedLegacy: false };
        } catch (_) {}
      }

      if (allowLegacyMachineId && !obj[VAULT_MARKER]) {
        try {
          const legacyKey = this._getLegacyMachineKey();
          return { plainText: this._decryptWithKey(obj, legacyKey), migratedLegacy: true };
        } catch (_) {}
      }

      if (fs.existsSync(this.keyFilePath)) {
        try {
          const key = this._getOrCreateRandomKey();
          return { plainText: this._decryptWithKey(obj, key), migratedLegacy: false };
        } catch (_) {}
      }
    }

    return { plainText: null, migratedLegacy: false };
  }

  readJson(filePath, fallbackValue = null) {
    if (!filePath || !fs.existsSync(filePath)) return fallbackValue;
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      if (!raw || !raw.trim()) return fallbackValue;
      const parsed = JSON.parse(raw);

      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.data && parsed.mode) {
        const { plainText, migratedLegacy } = this.decryptObject(parsed);
        if (!plainText) return fallbackValue;
        const decoded = JSON.parse(plainText);
        if (migratedLegacy) {
          this.writeJson(filePath, decoded);
        }
        return decoded;
      }

      // Migrate legacy unencrypted JSON cookie/session payload transparently on read
      this.writeJson(filePath, parsed);
      return parsed;
    } catch (_) {
      return fallbackValue;
    }
  }

  writeJson(filePath, value) {
    if (!filePath) return false;
    this._ensureDir(path.dirname(filePath));
    const plain = JSON.stringify(value);
    const envelope = this.encryptString(plain);
    const tmpPath = `${filePath}.tmp.${process.pid}`;
    fs.writeFileSync(tmpPath, JSON.stringify(envelope, null, 2), { mode: 0o600 });
    fs.renameSync(tmpPath, filePath);
    try { fs.chmodSync(filePath, 0o600); } catch (_) {}
    return true;
  }
}

module.exports = new SecretVault();
module.exports.SecretVault = SecretVault;
