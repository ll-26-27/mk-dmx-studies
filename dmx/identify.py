# /// script
# requires-python = ">=3.10"
# dependencies = ["pyserial", "pyftdi"]
# ///
"""identify.py: what kind of USB-DMX interface is plugged in?

1. Lists FTDI devices through libusb (pyftdi) with their USB product name. A cable that
   says "DMX USB PRO" has its own DMX chip and speaks the Enttec Pro protocol; a plain
   "FT232R USB UART" is usually an "Open DMX" cable, where the computer makes the timing.
2. Asks the first /dev/cu.usbserial-* port for its serial number in the Enttec Pro protocol
   (label 10). A reply means the Pro protocol works, and dmx.py and the app will too.

pyftdi needs the libusb C library, which macOS does not have: `brew install libusb` first.
Step 2 works without it (it uses macOS's built-in FTDI serial driver).

usage:  uv run identify.py            (or: uv run identify.py COM3 / /dev/ttyUSB0)
"""
import glob
import time

print("1. FTDI devices seen through libusb (pyftdi):")
try:
    from pyftdi.ftdi import Ftdi
    Ftdi.show_devices()
except Exception as e:  # no libusb, no device, or permissions
    print(f"   could not list ({type(e).__name__}: {e}). Is libusb installed (brew install libusb)?")

print("\n2. Enttec Pro 'get serial number' on the serial port:")
import os, sys
ports = [sys.argv[1]] if len(sys.argv) > 1 else [os.environ["DMX_PORT"]] if os.environ.get("DMX_PORT") else sorted(glob.glob("/dev/cu.usbserial-*")) + sorted(glob.glob("/dev/ttyUSB*"))
if not ports:
    print("   no /dev/cu.usbserial-* port: is the cable plugged in?")
else:
    import serial
    s = serial.Serial(ports[0], 57600, timeout=0.3)
    s.reset_input_buffer()
    s.write(bytes([0x7E, 10, 0, 0, 0xE7]))
    time.sleep(0.3)
    reply = s.read(64)
    s.close()
    if len(reply) >= 9 and reply[0] == 0x7E and reply[1] == 10:
        print(f"   {ports[0]}: replied {reply.hex(' ')}, serial {reply[4:8][::-1].hex()}. It speaks the Pro protocol.")
    else:
        print(f"   {ports[0]}: no Pro reply ({reply.hex(' ') or 'nothing'}). Probably an Open DMX cable: the computer must make the DMX timing itself.")
