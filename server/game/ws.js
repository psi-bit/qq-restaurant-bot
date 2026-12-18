// 极简 WebSocket 客户端（RFC6455），只为连 release.moe.qq.com 的游戏长连接
'use strict';
const tls = require('node:tls');
const crypto = require('node:crypto');

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) QQEX/9.9.38-55398 Chrome/144.0.7559.60 Electron/40.0.0 Safari/537.36 pcminiapp/3.3.18';

class GameSocket {
  constructor(url, options = {}) {
    this.url = new URL(url);
    this.options = options;
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.handshaken = false;
    this.closed = false;
    this.messages = [];
    this.listeners = [];
    this.closeListeners = [];
    this.fragments = [];
  }

  connect(timeoutMs = 10000) {
    const { hostname, port, pathname, search } = this.url;
    const path = `${pathname || '/'}${search || ''}`;
    const targetPort = Number(port || 443);

    return new Promise((resolve, reject) => {
      const socket = tls.connect({
        host: hostname,
        port: targetPort,
        servername: hostname,
        rejectUnauthorized: false,
      });
      this.socket = socket;

      const timer = setTimeout(() => {
        this.close();
        reject(new Error('WebSocket 握手超时'));
      }, timeoutMs);

      socket.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });

      socket.once('secureConnect', () => {
        const key = crypto.randomBytes(16).toString('base64');
        const headers = [
          `GET ${path} HTTP/1.1`,
          `Host: ${hostname}:${targetPort}`,
          'Connection: Upgrade',
          'Pragma: no-cache',
          'Cache-Control: no-cache',
          `User-Agent: ${this.options.userAgent || DEFAULT_UA}`,
          'Origin: file://',
          'Upgrade: websocket',
          'Sec-WebSocket-Version: 13',
          `Sec-WebSocket-Key: ${key}`,
          '',
          '',
        ];
        socket.write(headers.join('\r\n'));
      });

      const onData = (chunk) => {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        if (!this.handshaken) {
          const end = this.buffer.indexOf('\r\n\r\n');
          if (end === -1) return;
          const head = this.buffer.subarray(0, end).toString('latin1');
          if (!/^HTTP\/1\.1 101/.test(head)) {
            clearTimeout(timer);
            this.close();
            reject(new Error(`握手被拒绝: ${head.split('\r\n')[0]}`));
            return;
          }
          this.handshaken = true;
          clearTimeout(timer);
          this.buffer = this.buffer.subarray(end + 4);
          socket.removeListener('data', onData);
          socket.on('data', (buf) => this.onFrameData(buf));
          if (this.buffer.length) this.onFrameData(Buffer.alloc(0));
          resolve(this);
          return;
        }
      };
      socket.on('data', onData);
      socket.on('close', () => {
        this.closed = true;
        this.closeListeners.forEach((cb) => cb());
      });
      socket.on('error', (err) => {
        this.emit({ type: 'error', error: err });
      });
    });
  }

  emit(message) {
    if (message.type === 'binary') this.messages.push(message.data);
    this.listeners.forEach((cb) => cb(message));
  }

  onMessage(cb) {
    this.listeners.push(cb);
  }

  onClose(cb) {
    this.closeListeners.push(cb);
  }

  onFrameData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 2) {
      const first = this.buffer[0];
      const second = this.buffer[1];
      const fin = (first & 0x80) !== 0;
      const opcode = first & 0x0f;
      const masked = (second & 0x80) !== 0;
      let length = second & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (this.buffer.length < offset + 2) return;
        length = this.buffer.readUInt16BE(offset);
        offset += 2;
      } else if (length === 127) {
        if (this.buffer.length < offset + 8) return;
        length = Number(this.buffer.readBigUInt64BE(offset));
        offset += 8;
      }
      let mask = null;
      if (masked) {
        if (this.buffer.length < offset + 4) return;
        mask = this.buffer.subarray(offset, offset + 4);
        offset += 4;
      }
      if (this.buffer.length < offset + length) return;

      let payload = this.buffer.subarray(offset, offset + length);
      if (mask) {
        payload = Buffer.from(payload);
        for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
      }
      this.buffer = this.buffer.subarray(offset + length);

      if (opcode === 0x8) {
        this.close();
        return;
      }
      if (opcode === 0x9) {
        this.sendFrame(0xa, payload);
        continue;
      }
      if (opcode === 0xa) continue;

      if (opcode === 0x0) {
        this.fragments.push(payload);
        if (fin) {
          const merged = Buffer.concat(this.fragments);
          this.fragments = [];
          this.emit({ type: 'binary', data: merged });
        }
        continue;
      }

      if (opcode === 0x1 || opcode === 0x2) {
        if (fin) {
          this.emit({ type: 'binary', data: payload });
        } else {
          this.fragments = [payload];
        }
      }
    }
  }

  sendFrame(opcode, payload) {
    if (!this.socket || this.socket.destroyed) return;
    const mask = crypto.randomBytes(4);
    const masked = Buffer.from(payload);
    for (let i = 0; i < masked.length; i += 1) masked[i] ^= mask[i % 4];

    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.alloc(2);
      header[1] = 0x80 | len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[1] = 0x80 | 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    header[0] = 0x80 | opcode;
    this.socket.write(Buffer.concat([header, mask, masked]));
  }

  send(buf) {
    this.sendFrame(0x2, buf);
  }

  close() {
    if (this.socket && !this.socket.destroyed) {
      try {
        this.sendFrame(0x8, Buffer.alloc(0));
      } catch {
        /* ignore */
      }
      this.socket.destroy();
    }
    this.closed = true;
  }

  /** 等一条内容里包含 needle 的帧（按 latin1 匹配，够用）；连接关闭时立即失败 */
  waitFor(needle, timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
      if (this.closed) {
        reject(new Error(`连接已关闭（等待 ${needle}）`));
        return;
      }
      const check = (data) => {
        if (data.toString('latin1').includes(needle)) {
          cleanup();
          resolve(data);
          return true;
        }
        return false;
      };
      const onMessage = (msg) => {
        if (msg.type === 'binary') check(msg.data);
      };
      const onClose = () => {
        cleanup();
        reject(new Error(`连接已关闭（等待 ${needle}）`));
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`等待 ${needle} 超时`));
      }, timeoutMs);
      const cleanup = () => {
        clearTimeout(timer);
        this.listeners = this.listeners.filter((cb) => cb !== onMessage);
        this.closeListeners = this.closeListeners.filter((cb) => cb !== onClose);
      };
      this.listeners.push(onMessage);
      this.closeListeners.push(onClose);
    });
  }
}

module.exports = { GameSocket };
