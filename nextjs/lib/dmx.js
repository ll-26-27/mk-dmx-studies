// Talk to a "DMX USB PRO"-style interface (the DSD TECH SH-RS09B) from the browser with Web Serial.
// The widget has its own chip that makes the DMX signal and repeats the last frame it was given,
// so the page only sends a packet when the values change (throttled).
// Enttec Pro packet: 0x7E, label 6 (Output Only Send DMX), length LSB, MSB, start code 0, ch1..chN, 0xE7.

export function proPacket(channels) {
  const n = channels.length + 1;
  const pk = new Uint8Array(n + 5);
  pk.set([0x7e, 6, n & 0xff, n >> 8, 0], 0);
  pk.set(channels, 5);
  pk[pk.length - 1] = 0xe7;
  return pk;
}

// Pars: U'King ZQ01082 set to d001, d008, ... Channel map confirmed December 7, 2026:
// +0 dimmer, +1 red, +2 green, +3 blue (+4 to +6 not yet mapped; kept at 0).
export function parFrame(addrs, { r, g, b, dim = 255 }) {
  const u = new Uint8Array(512);
  for (const a of addrs) u.set([dim, r, g, b, 0, 0, 0].slice(0, Math.max(0, 513 - a)), a - 1);
  return u;
}

export class DmxPro {
  constructor() {
    this.port = null;
    this.writer = null;
    this.pending = null;
    this.busy = false;
    this.sent = 0;
  }
  get supported() {
    return typeof navigator !== "undefined" && "serial" in navigator;
  }
  get connected() {
    return !!this.writer;
  }
  async connect() {
    this.port = await navigator.serial.requestPort();
    await this.port.open({ baudRate: 57600 });
    this.writer = this.port.writable.getWriter();
  }
  async disconnect() {
    try {
      if (this.writer) {
        await this.writer.write(proPacket(new Uint8Array(512)));
        this.writer.releaseLock();
      }
      if (this.port) await this.port.close();
    } catch {}
    this.port = this.writer = null;
  }
  // Keep only the newest frame while a write is in flight.
  send(frame) {
    this.pending = frame;
    if (!this.busy) this.#drain();
  }
  async #drain() {
    this.busy = true;
    while (this.pending && this.writer) {
      const f = this.pending;
      this.pending = null;
      try {
        await this.writer.write(proPacket(f));
        this.sent++;
      } catch {
        break;
      }
    }
    this.busy = false;
  }
}
