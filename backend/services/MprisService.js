const path = require('path');
const fs = require('fs');
const net = require('net');
const {
  MSG_METHOD_CALL,
  MSG_METHOD_RETURN,
  MSG_ERROR,
  MSG_SIGNAL,
  WireWriter,
  encodeMessage,
  tryDecodeMessage,
  parseSessionBusAddress
} = require('./DBusWire');

const MPRIS_PATH = '/org/mpris/MediaPlayer2';
const IFACE_ROOT = 'org.mpris.MediaPlayer2';
const IFACE_PLAYER = 'org.mpris.MediaPlayer2.Player';
const IFACE_PROPS = 'org.freedesktop.DBus.Properties';
const IFACE_INTROSPECT = 'org.freedesktop.DBus.Introspectable';
const IFACE_PEER = 'org.freedesktop.DBus.Peer';

const INTROSPECTION_XML = `<!DOCTYPE node PUBLIC "-//freedesktop//DTD D-BUS Object Introspection 1.0//EN"
"http://www.freedesktop.org/standards/dbus/1.0/introspect.dtd">
<node>
  <interface name="org.freedesktop.DBus.Introspectable">
    <method name="Introspect"><arg name="data" type="s" direction="out"/></method>
  </interface>
  <interface name="org.freedesktop.DBus.Peer">
    <method name="Ping"/>
  </interface>
  <interface name="org.freedesktop.DBus.Properties">
    <method name="Get">
      <arg name="interface_name" type="s" direction="in"/>
      <arg name="property_name" type="s" direction="in"/>
      <arg name="value" type="v" direction="out"/>
    </method>
    <method name="GetAll">
      <arg name="interface_name" type="s" direction="in"/>
      <arg name="properties" type="a{sv}" direction="out"/>
    </method>
    <method name="Set">
      <arg name="interface_name" type="s" direction="in"/>
      <arg name="property_name" type="s" direction="in"/>
      <arg name="value" type="v" direction="in"/>
    </method>
    <signal name="PropertiesChanged">
      <arg name="interface_name" type="s"/>
      <arg name="changed_properties" type="a{sv}"/>
      <arg name="invalidated_properties" type="as"/>
    </signal>
  </interface>
  <interface name="org.mpris.MediaPlayer2">
    <method name="Raise"/>
    <method name="Quit"/>
    <property name="CanQuit" type="b" access="read"/>
    <property name="CanRaise" type="b" access="read"/>
    <property name="HasTrackList" type="b" access="read"/>
    <property name="Identity" type="s" access="read"/>
    <property name="DesktopEntry" type="s" access="read"/>
    <property name="SupportedUriSchemes" type="as" access="read"/>
    <property name="SupportedMimeTypes" type="as" access="read"/>
  </interface>
  <interface name="org.mpris.MediaPlayer2.Player">
    <method name="Next"/>
    <method name="Previous"/>
    <method name="Pause"/>
    <method name="PlayPause"/>
    <method name="Stop"/>
    <method name="Play"/>
    <method name="Seek"><arg name="Offset" type="x" direction="in"/></method>
    <method name="SetPosition">
      <arg name="TrackId" type="o" direction="in"/>
      <arg name="Position" type="x" direction="in"/>
    </method>
    <method name="OpenUri"><arg name="Uri" type="s" direction="in"/></method>
    <signal name="Seeked"><arg name="Position" type="x"/></signal>
    <property name="PlaybackStatus" type="s" access="read"/>
    <property name="LoopStatus" type="s" access="readwrite"/>
    <property name="Rate" type="d" access="readwrite"/>
    <property name="Shuffle" type="b" access="readwrite"/>
    <property name="Metadata" type="a{sv}" access="read"/>
    <property name="Volume" type="d" access="readwrite"/>
    <property name="Position" type="x" access="read"/>
    <property name="MinimumRate" type="d" access="read"/>
    <property name="MaximumRate" type="d" access="read"/>
    <property name="CanGoNext" type="b" access="read"/>
    <property name="CanGoPrevious" type="b" access="read"/>
    <property name="CanPlay" type="b" access="read"/>
    <property name="CanPause" type="b" access="read"/>
    <property name="CanSeek" type="b" access="read"/>
    <property name="CanControl" type="b" access="read"/>
  </interface>
</node>`;

class MprisService {
  constructor() {
    this.mainWindow = null;
    this.isInitialized = false;
    this.socket = null;
    this.nextSerial = 1;
    this.rxBuffer = Buffer.alloc(0);
    this.authBuffer = '';
    this.handshakePhase = 'auth'; // 'auth' | 'ready' | 'closed'
    this.busServiceName = '';
    this.loggedDbusError = false;

    this.currentPositionSeconds = 0;
    this.lastPositionUpdate = Date.now();
    this.isPlaying = false;
    this.playbackStatus = 'Stopped';
    this.loopStatus = 'None';
    this.shuffle = false;
    this.volume = 1.0;
    this.defaultIconUri = this.resolveDefaultIconUri();
    this.metadataEntries = {
      'mpris:trackid': { sig: 'o', val: '/org/mpris/MediaPlayer2/Track/idle' },
      'xesam:title': { sig: 's', val: 'Brave Music' },
      'xesam:artist': { sig: 'as', val: ['Ad-Free Music Platform'] },
      'xesam:album': { sig: 's', val: 'Brave Music' },
      'mpris:artUrl': { sig: 's', val: this.defaultIconUri }
    };
  }

  resolveDefaultIconUri() {
    const candidateIcons = [
      '/usr/share/icons/hicolor/scalable/apps/brave-music.svg',
      path.join(__dirname, '..', '..', 'src', 'assets', 'app-icon.svg'),
      path.join(__dirname, '..', '..', 'src', 'assets', 'cosl-logo.png')
    ];
    for (const icon of candidateIcons) {
      if (fs.existsSync(icon)) {
        return `file://${path.resolve(icon)}`;
      }
    }
    return '';
  }

  init({ mainWindow, busNameOverride = '' } = {}) {
    this.mainWindow = mainWindow || null;
    if (this.isInitialized) return;
    if (process.platform !== 'linux') {
      console.log('[MprisService] Non-Linux platform, MPRIS integration skipped.');
      return;
    }

    const busTarget = parseSessionBusAddress(process.env.DBUS_SESSION_BUS_ADDRESS);
    if (!busTarget) {
      console.warn('[MprisService] DBUS_SESSION_BUS_ADDRESS unavailable; MPRIS2 skipped.');
      return;
    }

    this.busServiceName = busNameOverride || (process.env.SNAP
      ? (process.env.SNAP_INSTANCE_NAME || process.env.SNAP_NAME || 'brave-music')
      : 'bravemusic');

    try {
      this.rxBuffer = Buffer.alloc(0);
      this.authBuffer = '';
      this.handshakePhase = 'auth';
      this.socket = net.createConnection(busTarget);

      this.socket.on('connect', () => {
        const uidHex = Buffer.from(String(typeof process.getuid === 'function' ? process.getuid() : 1000), 'ascii').toString('hex');
        this.socket.write(`\0AUTH EXTERNAL ${uidHex}\r\n`);
      });

      this.socket.on('data', (chunk) => this._onSocketData(chunk));
      this.socket.on('error', (err) => {
        if (!this.loggedDbusError) {
          this.loggedDbusError = true;
          console.warn('[MprisService] DBus notice:', err?.message || String(err));
        }
      });
      this.socket.on('close', () => {
        this.handshakePhase = 'closed';
        this.isInitialized = false;
      });
    } catch (err) {
      console.warn('[MprisService] Notice during MPRIS initialization:', err.message);
    }
  }

  _sendPacket(buf) {
    if (this.socket && !this.socket.destroyed && this.handshakePhase === 'ready') {
      this.socket.write(buf);
    }
  }

  _callDaemon(member, signature = '', writeBody = null) {
    const w = writeBody ? new WireWriter() : null;
    if (w && writeBody) writeBody(w);
    const pkt = encodeMessage({
      type: MSG_METHOD_CALL,
      serial: this.nextSerial++,
      destination: 'org.freedesktop.DBus',
      path: '/org/freedesktop/DBus',
      iface: 'org.freedesktop.DBus',
      member,
      signature: signature || undefined,
      bodyWriter: w
    });
    this._sendPacket(pkt);
  }

  _onSocketData(chunk) {
    if (this.handshakePhase === 'auth') {
      this.authBuffer += chunk.toString('latin1');
      const nlIdx = this.authBuffer.indexOf('\r\n');
      if (nlIdx === -1) return;
      const line = this.authBuffer.slice(0, nlIdx);
      const restLatin1 = this.authBuffer.slice(nlIdx + 2);
      if (!line.startsWith('OK ')) {
        console.warn('[MprisService] DBus SASL auth declined:', line);
        this.socket.destroy();
        return;
      }
      this.handshakePhase = 'ready';
      this.socket.write('BEGIN\r\n');
      this._callDaemon('Hello');
      const fullBusName = `org.mpris.MediaPlayer2.${this.busServiceName}`;
      this._callDaemon('RequestName', 'su', (w) => {
        w.writeString(fullBusName);
        w.writeUInt32(0);
      });
      this.isInitialized = true;
      console.log(`[MprisService] Linux MPRIS2 media controller initialized cleanly (${fullBusName})`);

      if (restLatin1.length > 0) {
        this.rxBuffer = Buffer.from(restLatin1, 'latin1');
      } else {
        return;
      }
    } else {
      this.rxBuffer = this.rxBuffer.length > 0 ? Buffer.concat([this.rxBuffer, chunk]) : chunk;
    }

    while (this.rxBuffer.length >= 16) {
      let decoded = null;
      try {
        decoded = tryDecodeMessage(this.rxBuffer);
      } catch (err) {
        this.rxBuffer = Buffer.alloc(0);
        return;
      }
      if (!decoded) break;
      this.rxBuffer = this.rxBuffer.subarray(decoded.bytesConsumed);
      this._handleMessage(decoded.message);
    }
  }

  _estimatePositionUs() {
    if (!this.isPlaying) {
      return BigInt(Math.round(Math.max(0, this.currentPositionSeconds) * 1000000));
    }
    const elapsedSec = (Date.now() - this.lastPositionUpdate) / 1000;
    return BigInt(Math.round(Math.max(0, this.currentPositionSeconds + elapsedSec) * 1000000));
  }

  _getRootProps() {
    return {
      CanQuit: { sig: 'b', val: true },
      CanRaise: { sig: 'b', val: true },
      HasTrackList: { sig: 'b', val: false },
      Identity: { sig: 's', val: 'Brave Music' },
      DesktopEntry: { sig: 's', val: 'brave-music' },
      SupportedUriSchemes: { sig: 'as', val: ['file', 'http', 'https'] },
      SupportedMimeTypes: {
        sig: 'as',
        val: ['audio/mpeg', 'audio/mp3', 'audio/ogg', 'audio/wav', 'audio/flac', 'audio/mp4', 'audio/webm', 'audio/aac']
      }
    };
  }

  _getPlayerProps() {
    return {
      PlaybackStatus: { sig: 's', val: this.playbackStatus },
      LoopStatus: { sig: 's', val: this.loopStatus },
      Rate: { sig: 'd', val: 1.0 },
      Shuffle: { sig: 'b', val: this.shuffle },
      Metadata: { sig: 'a{sv}', val: this.metadataEntries },
      Volume: { sig: 'd', val: this.volume },
      Position: { sig: 'x', val: this._estimatePositionUs() },
      MinimumRate: { sig: 'd', val: 1.0 },
      MaximumRate: { sig: 'd', val: 1.0 },
      CanGoNext: { sig: 'b', val: true },
      CanGoPrevious: { sig: 'b', val: true },
      CanPlay: { sig: 'b', val: true },
      CanPause: { sig: 'b', val: true },
      CanSeek: { sig: 'b', val: true },
      CanControl: { sig: 'b', val: true }
    };
  }

  _reply(callMsg, signature = '', writeBody = null) {
    if (callMsg.flags & 0x01) return; // NO_REPLY_EXPECTED
    const w = writeBody ? new WireWriter() : null;
    if (w && writeBody) writeBody(w);
    this._sendPacket(encodeMessage({
      type: MSG_METHOD_RETURN,
      serial: this.nextSerial++,
      replySerial: callMsg.serial,
      destination: callMsg.sender || undefined,
      signature: signature || undefined,
      bodyWriter: w
    }));
  }

  _replyError(callMsg, errorName, message) {
    if (callMsg.flags & 0x01) return;
    const w = new WireWriter();
    w.writeString(message);
    this._sendPacket(encodeMessage({
      type: MSG_ERROR,
      serial: this.nextSerial++,
      errorName,
      replySerial: callMsg.serial,
      destination: callMsg.sender || undefined,
      signature: 's',
      bodyWriter: w
    }));
  }

  _emitPropertiesChanged(ifaceName, changedProps) {
    if (!this.isInitialized) return;
    const w = new WireWriter();
    w.writeString(ifaceName);
    w.writeDictSv(changedProps);
    w.writeStringArray([]);
    this._sendPacket(encodeMessage({
      type: MSG_SIGNAL,
      serial: this.nextSerial++,
      path: MPRIS_PATH,
      iface: IFACE_PROPS,
      member: 'PropertiesChanged',
      signature: 'sa{sv}as',
      bodyWriter: w
    }));
  }

  _handleMessage(msg) {
    if (msg.type !== MSG_METHOD_CALL) return;

    if (msg.iface === IFACE_PEER && msg.member === 'Ping') {
      return this._reply(msg);
    }

    if (msg.path !== MPRIS_PATH) {
      return this._replyError(msg, 'org.freedesktop.DBus.Error.UnknownObject', `Unknown path: ${msg.path}`);
    }

    if (msg.iface === IFACE_INTROSPECT && msg.member === 'Introspect') {
      return this._reply(msg, 's', (w) => w.writeString(INTROSPECTION_XML));
    }

    if (msg.iface === IFACE_PROPS) {
      if (msg.member === 'Get') {
        const [ifaceName, propName] = msg.body;
        const map = ifaceName === IFACE_ROOT ? this._getRootProps() : this._getPlayerProps();
        const prop = map[propName];
        if (!prop) {
          return this._replyError(msg, 'org.freedesktop.DBus.Error.UnknownProperty', `Unknown property: ${propName}`);
        }
        return this._reply(msg, 'v', (w) => w.writeVariant(prop.sig, prop.val));
      }
      if (msg.member === 'GetAll') {
        const [ifaceName] = msg.body;
        let props;
        if (ifaceName === IFACE_ROOT) props = this._getRootProps();
        else if (ifaceName === IFACE_PLAYER) props = this._getPlayerProps();
        else props = { ...this._getRootProps(), ...this._getPlayerProps() };
        return this._reply(msg, 'a{sv}', (w) => w.writeDictSv(props));
      }
      if (msg.member === 'Set') {
        const [_ifaceName, propName, val] = msg.body;
        if (propName === 'Volume') {
          this.volume = Math.max(0, Math.min(1, Number(val) || 0));
          this.sendCommand('setvolume', { volume: this.volume });
        } else if (propName === 'Shuffle') {
          this.shuffle = Boolean(val);
          this.sendCommand('shuffle', { shuffle: this.shuffle });
        } else if (propName === 'LoopStatus') {
          this.loopStatus = String(val || 'None');
          this.sendCommand('loopstatus', { loopStatus: this.loopStatus });
        }
        return this._reply(msg);
      }
    }

    if (msg.iface === IFACE_ROOT) {
      if (msg.member === 'Raise') {
        this.raiseWindow();
        return this._reply(msg);
      }
      if (msg.member === 'Quit') {
        this._reply(msg);
        this.quitApp();
        return;
      }
    }

    if (msg.iface === IFACE_PLAYER) {
      switch (msg.member) {
        case 'Play':
          this.sendCommand('play');
          return this._reply(msg);
        case 'Pause':
          this.sendCommand('pause');
          return this._reply(msg);
        case 'PlayPause':
          this.sendCommand('playpause');
          return this._reply(msg);
        case 'Stop':
          this.sendCommand('stop');
          return this._reply(msg);
        case 'Next':
          this.sendCommand('next');
          return this._reply(msg);
        case 'Previous':
          this.sendCommand('previous');
          return this._reply(msg);
        case 'Seek': {
          const offsetSec = Number(msg.body[0] || 0n) / 1000000;
          this.sendCommand('seek', { offset: offsetSec });
          return this._reply(msg);
        }
        case 'SetPosition': {
          const positionSec = Number(msg.body[1] || 0n) / 1000000;
          this.sendCommand('setposition', { position: positionSec });
          return this._reply(msg);
        }
        default:
          break;
      }
    }

    this._replyError(msg, 'org.freedesktop.DBus.Error.UnknownMethod', `Unknown method: ${msg.iface}.${msg.member}`);
  }

  raiseWindow() {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      if (this.mainWindow.isMinimized()) this.mainWindow.restore();
      this.mainWindow.show();
      this.mainWindow.focus();
    }
  }

  quitApp() {
    try {
      const app = require('../config/electronBridge')()?.app;
      if (app) app.quit();
    } catch (_) {}
  }

  sendCommand(action, data = {}) {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send('mpris-command', { action, ...data });
    }
  }

  updateState(stateData = {}) {
    try {
      const {
        title,
        artist,
        album,
        duration,
        position,
        artworkUrl,
        isPlaying,
        isPaused,
        isStopped,
        trackId
      } = stateData;

      if (position !== undefined && typeof position === 'number') {
        this.currentPositionSeconds = Math.max(0, position);
        this.lastPositionUpdate = Date.now();
      }

      let artUri = this.defaultIconUri;
      if (artworkUrl && typeof artworkUrl === 'string' && artworkUrl.trim()) {
        const trimmed = artworkUrl.trim();
        if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('file://')) {
          artUri = trimmed;
        } else if (path.isAbsolute(trimmed) && fs.existsSync(trimmed)) {
          artUri = `file://${trimmed}`;
        }
      }

      const rawId = (trackId || title || '0').toString();
      const sanitizedId = rawId.replace(/[^a-zA-Z0-9_]/g, '_').substring(0, 32) || '0';
      const changed = {};

      if (title || artist) {
        const nextMeta = {
          'mpris:trackid': { sig: 'o', val: `/org/mpris/MediaPlayer2/Track/${sanitizedId}` },
          'xesam:title': { sig: 's', val: title || 'Unknown Title' },
          'xesam:artist': { sig: 'as', val: [artist || 'Brave Music'] },
          'xesam:album': { sig: 's', val: album || 'Brave Music' },
          'mpris:artUrl': { sig: 's', val: artUri }
        };
        if (duration !== undefined && typeof duration === 'number' && duration > 0) {
          nextMeta['mpris:length'] = { sig: 'x', val: BigInt(Math.round(duration * 1000000)) };
        }
        this.metadataEntries = nextMeta;
        changed.Metadata = { sig: 'a{sv}', val: this.metadataEntries };
      }

      if (isPlaying !== undefined) {
        this.isPlaying = Boolean(isPlaying);
        this.playbackStatus = this.isPlaying ? 'Playing' : (isStopped ? 'Stopped' : 'Paused');
        changed.PlaybackStatus = { sig: 's', val: this.playbackStatus };
      } else if (isPaused) {
        this.isPlaying = false;
        this.playbackStatus = 'Paused';
        changed.PlaybackStatus = { sig: 's', val: this.playbackStatus };
      } else if (isStopped) {
        this.isPlaying = false;
        this.playbackStatus = 'Stopped';
        changed.PlaybackStatus = { sig: 's', val: this.playbackStatus };
      }

      if (Object.keys(changed).length > 0 && this.isInitialized) {
        this._emitPropertiesChanged(IFACE_PLAYER, changed);
      }
      return { success: true };
    } catch (err) {
      console.warn('[MprisService] Failed to update state:', err.message);
      return { success: false, error: err.message };
    }
  }

  stop() {
    this.isPlaying = false;
    this.playbackStatus = 'Stopped';
    if (this.isInitialized) {
      try {
        this._emitPropertiesChanged(IFACE_PLAYER, {
          PlaybackStatus: { sig: 's', val: 'Stopped' }
        });
      } catch (_) {}
    }
    if (this.socket && !this.socket.destroyed) {
      try { this.socket.end(); } catch (_) {}
      this.socket = null;
    }
    this.isInitialized = false;
  }
}

module.exports = new MprisService();
module.exports.MprisService = MprisService;
