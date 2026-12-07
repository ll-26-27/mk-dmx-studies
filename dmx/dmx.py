# /// script
# requires-python = ">=3.10"
# dependencies = ["pyserial"]
# ///
"""dmx.py: drive DMX lights from the terminal through a "DMX USB PRO"-style interface.

The DSD TECH SH-RS09B cable identifies itself as "DMX USB PRO": it has its own chip that
generates the DMX signal, and the computer sends it Enttec Pro packets over USB serial.
The widget keeps repeating the last frame it was given, so `set` sends once and exits.

usage (from this folder):
  uv run dmx.py info                         port and the widget's serial number
  uv run dmx.py color red [--addr 1 8 15]    named colour on one or more pars
  uv run dmx.py set 255 80 0 [--dim 200]     red green blue (0-255), dimmer optional
  uv run dmx.py raw 1=255 2=255              any channels, the rest 0
  uv run dmx.py chase [--secs 10] [--step 0.4] [--addr 1 8]
  uv run dmx.py off                          blackout
  add --port /dev/cu.usbserial-XXXX (or COM3 on Windows) before the command to pick the cable

Pars: U'King ZQ01082 (36W RGB) set to d001 on the display. Channel map confirmed on
December 7, 2026: 1 dimmer, 2 red, 3 green, 4 blue (5 to 7 not yet mapped). For more
pars, give each its own address 7 apart (d001, d008, d015, ...) and pass them to --addr.
"""
import argparse
import glob
import os
import sys
import time

import serial

COLORS = {
    "red": (255, 0, 0), "green": (0, 255, 0), "blue": (0, 0, 255),
    "yellow": (255, 255, 0), "cyan": (0, 255, 255), "magenta": (255, 0, 255),
    "white": (255, 255, 255), "orange": (255, 80, 0), "purple": (120, 0, 255),
    "pink": (255, 40, 120), "off": (0, 0, 0),
}
CHASE = ["red", "green", "blue", "yellow", "cyan", "magenta", "white"]


def find_port(explicit=None):
    """--port, then $DMX_PORT, then the first macOS / Linux FTDI serial port."""
    port = explicit or os.environ.get("DMX_PORT")
    if port:
        return port
    ports = sorted(glob.glob("/dev/cu.usbserial-*")) + sorted(glob.glob("/dev/ttyUSB*"))
    if not ports:
        sys.exit("No USB-DMX cable found (no /dev/cu.usbserial-* or /dev/ttyUSB*). Is it plugged in? "
                 "On Windows pass --port COM3 (see Device Manager for the number).")
    return ports[0]


class Widget:
    """Enttec DMX USB Pro protocol: 0x7E, label, length LSB, length MSB, data, 0xE7."""

    def __init__(self, port=None):
        self.port = port or find_port()
        self.s = serial.Serial(self.port, 57600, timeout=0.2)

    def packet(self, label, data=b""):
        n = len(data)
        self.s.write(bytes([0x7E, label, n & 0xFF, n >> 8]) + bytes(data) + bytes([0xE7]))

    def send(self, channels):
        """Label 6, Output Only Send DMX: start code 0, then the channel values."""
        self.packet(6, bytes([0]) + bytes(channels))

    def serial_number(self):
        self.s.reset_input_buffer()
        self.packet(10)
        time.sleep(0.3)
        reply = self.s.read(64)
        if len(reply) >= 9 and reply[0] == 0x7E and reply[1] == 10:
            return reply[4:8][::-1].hex()
        return None

    def close(self):
        self.s.close()


def frame(addrs, r, g, b, dim=255):
    data = [0] * 512
    for a in addrs:
        data[a - 1:a + 3] = [dim, r, g, b]
    return data


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("info")
    sub.add_parser("off")
    c = sub.add_parser("color"); c.add_argument("name", choices=sorted(COLORS))
    s = sub.add_parser("set"); s.add_argument("rgb", type=int, nargs=3)
    r = sub.add_parser("raw"); r.add_argument("pairs", nargs="+", help="channel=value")
    ch = sub.add_parser("chase"); ch.add_argument("--secs", type=float, default=10); ch.add_argument("--step", type=float, default=0.4)
    for sp in (c, s, ch):
        sp.add_argument("--addr", type=int, nargs="+", default=[1], help="start addresses of the pars (default 1)")
        sp.add_argument("--dim", type=int, default=255, help="master dimmer 0-255 (default 255)")
    p.add_argument("--port", help="serial port (default: $DMX_PORT, else the first /dev/cu.usbserial-* or /dev/ttyUSB*)")
    a = p.parse_args()

    w = Widget(find_port(a.port))
    try:
        if a.cmd == "info":
            print("port:", w.port)
            print("widget serial number:", w.serial_number() or "(no reply: not a Pro-style widget?)")
        elif a.cmd == "off":
            w.send([0] * 512)
        elif a.cmd == "color":
            w.send(frame(a.addr, *COLORS[a.name], dim=a.dim))
        elif a.cmd == "set":
            w.send(frame(a.addr, *a.rgb, dim=a.dim))
        elif a.cmd == "raw":
            data = [0] * 512
            for pair in a.pairs:
                k, v = pair.split("=")
                data[int(k) - 1] = int(v)
            w.send(data)
        elif a.cmd == "chase":
            t0 = time.time()
            while time.time() - t0 < a.secs:
                name = CHASE[int((time.time() - t0) / a.step) % len(CHASE)]
                w.send(frame(a.addr, *COLORS[name], dim=a.dim))
                time.sleep(0.03)
            w.send([0] * 512)
        time.sleep(0.05)  # let the last packet leave before the port closes
    finally:
        w.close()


if __name__ == "__main__":
    main()
