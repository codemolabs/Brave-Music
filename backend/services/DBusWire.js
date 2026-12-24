// Minimal pure-Node D-Bus binary wire encoder/decoder for Linux session bus MPRIS2.
// Implements D-Bus Specification v1 (little-endian) with zero external packages.

const ENDIAN_LE = 0x6c; // 'l'
const MSG_METHOD_CALL = 1;
const MSG_METHOD_RETURN = 2;
const MSG_ERROR = 3;
const MSG_SIGNAL = 4;

const HDR_PATH = 1;
const HDR_INTERFACE = 2;
const HDR_MEMBER = 3;
const HDR_ERROR_NAME = 4;
const HDR_REPLY_SERIAL = 5;
const HDR_DESTINATION = 6;
const HDR_SENDER = 7;
const HDR_SIGNATURE = 8;

class WireWriter {
  constructor() {
    this.chunks = [];
    this.offset = 0;
  }

  align(boundary) {
    const pad = (boundary - (this.offset % boundary)) % boundary;
    if (pad > 0) {
      this.chunks.push(Buffer.alloc(pad));
      this.offset += pad;
    }
  }

  writeByte(val) {
    const b = Buffer.allocUnsafe(1);
    b.writeUInt8(val & 0xff, 0);
    this.chunks.push(b);
    this.offset += 1;
  }

  writeBoolean(val) {
    this.writeUInt32(val ? 1 : 0);
  }

  writeUInt32(val) {
    this.align(4);
    const b = Buffer.allocUnsafe(4);
    b.writeUInt32LE(val >>> 0, 0);
    this.chunks.push(b);
    this.offset += 4;
  }

  writeInt64(val) {
    this.align(8);
    const b = Buffer.allocUnsafe(8);
    b.writeBigInt64LE(BigInt(val), 0);
    this.chunks.push(b);
    this.offset += 8;
  }

  writeDouble(val) {
    this.align(8);
    const b = Buffer.allocUnsafe(8);
    b.writeDoubleLE(Number(val) || 0, 0);
    this.chunks.push(b);
    this.offset += 8;
  }

  writeString(str) {
    this.align(4);
    const utf8 = Buffer.from(String(str ?? ''), 'utf8');
    const lenBuf = Buffer.allocUnsafe(4);
    lenBuf.writeUInt32LE(utf8.length, 0);
    this.chunks.push(lenBuf, utf8, Buffer.from([0]));
    this.offset += 4 + utf8.length + 1;
  }

  writeSignature(sig) {
    const ascii = Buffer.from(String(sig ?? ''), 'ascii');
    const lenBuf = Buffer.from([ascii.length & 0xff]);
    this.chunks.push(lenBuf, ascii, Buffer.from([0]));
    this.offset += 1 + ascii.length + 1;
  }

  writeVariant(sig, value) {
    this.writeSignature(sig);
    this.writeTypedValue(sig, value);
  }

  writeStringArray(items) {
    this.align(4);
    const lenChunk = Buffer.allocUnsafe(4);
    this.chunks.push(lenChunk);
    this.offset += 4;
    this.align(4);
    const startOffset = this.offset;
    for (const item of items || []) {
      this.writeString(item);
    }
    lenChunk.writeUInt32LE(this.offset - startOffset, 0);
  }

  writeDictSv(entries) {
    this.align(4);
    const lenChunk = Buffer.allocUnsafe(4);
    this.chunks.push(lenChunk);
    this.offset += 4;
    this.align(8); // dict entries {sv} require 8-byte alignment even when empty
    const startOffset = this.offset;
    for (const [key, entry] of Object.entries(entries || {})) {
      if (!entry || entry.sig === undefined) continue;
      this.align(8);
      this.writeString(key);
      this.writeVariant(entry.sig, entry.val);
    }
    lenChunk.writeUInt32LE(this.offset - startOffset, 0);
  }

  writeHeaderFields(fields) {
    this.align(4);
    const lenChunk = Buffer.allocUnsafe(4);
    this.chunks.push(lenChunk);
    this.offset += 4;
    this.align(8);
    const startOffset = this.offset;
    for (const f of fields) {
      this.align(8);
      this.writeByte(f.code);
      this.writeVariant(f.sig, f.val);
    }
    lenChunk.writeUInt32LE(this.offset - startOffset, 0);
  }

  writeTypedValue(sig, value) {
    switch (sig) {
      case 'y': return this.writeByte(value);
      case 'b': return this.writeBoolean(value);
      case 'u': return this.writeUInt32(value);
      case 'x': return this.writeInt64(value);
      case 'd': return this.writeDouble(value);
      case 's':
      case 'o': return this.writeString(value);
      case 'g': return this.writeSignature(value);
      case 'as': return this.writeStringArray(value);
      case 'a{sv}': return this.writeDictSv(value);
      default:
        throw new Error(`Unsupported D-Bus write signature: ${sig}`);
    }
  }

  toBuffer() {
    return Buffer.concat(this.chunks, this.offset);
  }
}

class WireReader {
  constructor(buf, le = true) {
    this.buf = buf;
    this.le = le;
    this.offset = 0;
  }

  align(boundary) {
    const pad = (boundary - (this.offset % boundary)) % boundary;
    this.offset += pad;
  }

  readUInt32() {
    this.align(4);
    const v = this.le ? this.buf.readUInt32LE(this.offset) : this.buf.readUInt32BE(this.offset);
    this.offset += 4;
    return v;
  }

  readInt64() {
    this.align(8);
    const v = this.le ? this.buf.readBigInt64LE(this.offset) : this.buf.readBigInt64BE(this.offset);
    this.offset += 8;
    return v;
  }

  readDouble() {
    this.align(8);
    const v = this.le ? this.buf.readDoubleLE(this.offset) : this.buf.readDoubleBE(this.offset);
    this.offset += 8;
    return v;
  }

  readByte() {
    const v = this.buf.readUInt8(this.offset);
    this.offset += 1;
    return v;
  }

  readString() {
    const len = this.readUInt32();
    const s = this.buf.toString('utf8', this.offset, this.offset + len);
    this.offset += len + 1;
    return s;
  }

  readSignature() {
    const len = this.readByte();
    const s = this.buf.toString('ascii', this.offset, this.offset + len);
    this.offset += len + 1;
    return s;
  }

  readVariant() {
    const sig = this.readSignature();
    return this.readSingle(sig);
  }

  readSingle(sig) {
    switch (sig) {
      case 'y': return this.readByte();
      case 'b': return this.readUInt32() !== 0;
      case 'u': return this.readUInt32();
      case 'x': return this.readInt64();
      case 'd': return this.readDouble();
      case 's':
      case 'o': return this.readString();
      case 'g': return this.readSignature();
      case 'v': return this.readVariant();
      default:
        return null;
    }
  }

  readArgs(signature) {
    const args = [];
    if (!signature) return args;
    let i = 0;
    while (i < signature.length) {
      const ch = signature[i];
      if (ch === 'a' || ch === '(' || ch === '{') {
        break; // Not needed for incoming MPRIS2 calls
      }
      args.push(this.readSingle(ch));
      i += 1;
    }
    return args;
  }
}

function encodeMessage({ type, flags = 0, serial, path, iface, member, errorName, replySerial, destination, signature, bodyWriter }) {
  const bodyBuf = bodyWriter ? bodyWriter.toBuffer() : Buffer.alloc(0);
  const w = new WireWriter();
  w.writeByte(ENDIAN_LE);
  w.writeByte(type);
  w.writeByte(flags);
  w.writeByte(1); // protocol version
  w.writeUInt32(bodyBuf.length);
  w.writeUInt32(serial);

  const fields = [];
  if (path) fields.push({ code: HDR_PATH, sig: 'o', val: path });
  if (iface) fields.push({ code: HDR_INTERFACE, sig: 's', val: iface });
  if (member) fields.push({ code: HDR_MEMBER, sig: 's', val: member });
  if (errorName) fields.push({ code: HDR_ERROR_NAME, sig: 's', val: errorName });
  if (replySerial !== undefined && replySerial !== null) fields.push({ code: HDR_REPLY_SERIAL, sig: 'u', val: replySerial });
  if (destination) fields.push({ code: HDR_DESTINATION, sig: 's', val: destination });
  if (signature) fields.push({ code: HDR_SIGNATURE, sig: 'g', val: signature });

  w.writeHeaderFields(fields);
  w.align(8);
  const hdrBuf = w.toBuffer();
  return bodyBuf.length > 0 ? Buffer.concat([hdrBuf, bodyBuf]) : hdrBuf;
}

function tryDecodeMessage(buffer) {
  if (buffer.length < 16) return null;
  const le = buffer[0] === ENDIAN_LE;
  if (!le && buffer[0] !== 0x42 /* 'B' */) {
    throw new Error('Invalid D-Bus endian byte');
  }
  const type = buffer[1];
  const flags = buffer[2];
  const bodyLen = le ? buffer.readUInt32LE(4) : buffer.readUInt32BE(4);
  const serial = le ? buffer.readUInt32LE(8) : buffer.readUInt32BE(8);
  const fieldsLen = le ? buffer.readUInt32LE(12) : buffer.readUInt32BE(12);
  const headerTotal = (16 + fieldsLen + 7) & ~7;
  const totalLen = headerTotal + bodyLen;
  if (buffer.length < totalLen) return null;

  const msgBuf = buffer.subarray(0, totalLen);
  const r = new WireReader(msgBuf, le);
  r.offset = 16;
  const fieldsEnd = 16 + fieldsLen;
  const headers = {};
  while (r.offset < fieldsEnd) {
    r.align(8);
    if (r.offset >= fieldsEnd) break;
    const code = r.readByte();
    const val = r.readVariant();
    headers[code] = val;
  }

  r.offset = headerTotal;
  const sig = headers[HDR_SIGNATURE] || '';
  const body = bodyLen > 0 ? r.readArgs(sig) : [];

  return {
    message: {
      type,
      flags,
      serial,
      path: headers[HDR_PATH] || '',
      iface: headers[HDR_INTERFACE] || '',
      member: headers[HDR_MEMBER] || '',
      errorName: headers[HDR_ERROR_NAME] || '',
      replySerial: headers[HDR_REPLY_SERIAL],
      destination: headers[HDR_DESTINATION] || '',
      sender: headers[HDR_SENDER] || '',
      signature: sig,
      body
    },
    bytesConsumed: totalLen
  };
}

function parseSessionBusAddress(addr) {
  if (!addr || typeof addr !== 'string') return null;
  for (const part of addr.split(';')) {
    const trimmed = part.trim();
    if (!trimmed.startsWith('unix:')) continue;
    const kv = trimmed.slice(5).split(',');
    for (const entry of kv) {
      const eq = entry.indexOf('=');
      if (eq === -1) continue;
      const k = entry.slice(0, eq).trim();
      const v = decodeURIComponent(entry.slice(eq + 1).trim());
      if (k === 'path' && v) return { path: v };
      if (k === 'abstract' && v) return { path: `\0${v}` };
    }
  }
  return null;
}

module.exports = {
  MSG_METHOD_CALL,
  MSG_METHOD_RETURN,
  MSG_ERROR,
  MSG_SIGNAL,
  WireWriter,
  encodeMessage,
  tryDecodeMessage,
  parseSessionBusAddress
};
