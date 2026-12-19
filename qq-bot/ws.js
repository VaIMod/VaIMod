'use strict';
/**
 * 极简 WebSocket 客户端（RFC 6455），零依赖。
 * 只实现 QQ Gateway 需要的能力：wss 握手、文本帧、ping/pong、close、分片重组。
 * 用法：const ws = new WsClient(url); ws.on('open'|'message'|'close'|'error', fn); ws.send(str); ws.close();
 */
const tls = require('node:tls');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

const OP_CONT = 0x0;
const OP_TEXT = 0x1;
const OP_BINARY = 0x2;
const OP_CLOSE = 0x8;
const OP_PING = 0x9;
const OP_PONG = 0xa;

class WsClient extends EventEmitter {
  constructor(url, options = {}) {
    super();
    this.url = url;
    this.options = options;
    this.socket = null;
    this.closed = false;
    this._buffer = Buffer.alloc(0);
    this._fragments = [];
    this._fragmentOp = 0;
  }

  connect() {
    const u = new URL(this.url);
    const port = u.port ? Number(u.port) : 443;
    const key = crypto.randomBytes(16).toString('base64');
    const expected = crypto
      .createHash('sha1')
      .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');

    const socket = tls.connect(
      {
        host: u.hostname,
        port,
        servername: u.hostname,
        rejectUnauthorized: false,
      },
      () => {
        const path = u.pathname + (u.search || '');
        const req =
          `GET ${path} HTTP/1.1\r\n` +
          `Host: ${u.host}\r\n` +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          `Sec-WebSocket-Key: ${key}\r\n` +
          'Sec-WebSocket-Version: 13\r\n' +
          'User-Agent: VaIMod-QQBot/1.0\r\n\r\n';
        socket.write(req);
      },
    );
    this.socket = socket;

    socket.on('secureConnect', () => {
      /* 握手数据在 data 事件里处理 */
    });
    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('error', (err) => {
      if (!this.closed) this.emit('error', err);
    });
    socket.on('close', () => {
      if (!this.closed) this.emit('close', 1006, 'socket closed');
    });
    socket.setNoDelay(true);
    this._expectedAccept = expected;
    this._handshakeDone = false;
    return this;
  }

  _onData(chunk) {
    this._buffer = Buffer.concat([this._buffer, chunk]);
    if (!this._handshakeDone) {
      const idx = this._buffer.indexOf('\r\n\r\n');
      if (idx === -1) return;
      const head = this._buffer.slice(0, idx).toString('utf8');
      this._buffer = this._buffer.slice(idx + 4);
      const statusLine = head.split('\r\n')[0] || '';
      if (!/101/.test(statusLine)) {
        this.emit('error', new Error('websocket handshake failed: ' + statusLine));
        this.close();
        return;
      }
      this._handshakeDone = true;
      this.emit('open');
    }
    this._parseFrames();
  }

  _parseFrames() {
    for (;;) {
      const buf = this._buffer;
      if (buf.length < 2) return;
      const b0 = buf[0];
      const b1 = buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (buf.length < offset + 2) return;
        len = buf.readUInt16BE(offset);
        offset += 2;
      } else if (len === 127) {
        if (buf.length < offset + 8) return;
        len = Number(buf.readBigUInt64BE(offset));
        offset += 8;
      }
      let mask = null;
      if (masked) {
        if (buf.length < offset + 4) return;
        mask = buf.slice(offset, offset + 4);
        offset += 4;
      }
      if (buf.length < offset + len) return;
      let payload = buf.slice(offset, offset + len);
      if (mask) {
        payload = Buffer.from(payload);
        for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
      }
      this._buffer = buf.slice(offset + len);

      if (opcode === OP_PING) {
        this._sendFrame(OP_PONG, payload);
        continue;
      }
      if (opcode === OP_PONG) continue;
      if (opcode === OP_CLOSE) {
        this.close();
        continue;
      }
      if (opcode === OP_CONT) {
        this._fragments.push(payload);
        if (fin) {
          const data = Buffer.concat(this._fragments);
          const op = this._fragmentOp;
          this._fragments = [];
          this._fragmentOp = 0;
          if (op === OP_TEXT) this.emit('message', data.toString('utf8'));
          else if (op === OP_BINARY) this.emit('binary', data);
        }
        continue;
      }
      if (!fin) {
        this._fragmentOp = opcode;
        this._fragments = [payload];
        continue;
      }
      if (opcode === OP_TEXT) this.emit('message', payload.toString('utf8'));
      else if (opcode === OP_BINARY) this.emit('binary', payload);
    }
  }

  _sendFrame(opcode, payload) {
    if (!this.socket || this.socket.destroyed) return;
    const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
    const len = data.length;
    let header;
    if (len < 126) {
      header = Buffer.alloc(6);
      header[1] = 0x80 | len;
    } else if (len < 65536) {
      header = Buffer.alloc(8);
      header[1] = 0x80 | 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(14);
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    header[0] = 0x80 | opcode;
    const mask = crypto.randomBytes(4);
    mask.copy(header, header.length - 4);
    const masked = Buffer.from(data);
    for (let i = 0; i < masked.length; i += 1) masked[i] ^= mask[i % 4];
    this.socket.write(Buffer.concat([header, masked]));
  }

  send(text) {
    this._sendFrame(OP_TEXT, Buffer.from(String(text), 'utf8'));
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try {
      if (this.socket && !this.socket.destroyed) {
        this._sendFrame(OP_CLOSE, Buffer.alloc(0));
        this.socket.end();
      }
    } catch {
      /* ignore */
    }
    this.emit('close', 1000, 'closed by client');
  }
}

module.exports = { WsClient };
