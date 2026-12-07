# mk-dmx-studies

Driving LED par lights from a computer through a cheap USB-to-DMX cable: a Python command line, a manual board, a channel-probing page with a webcam, and a MediaPipe page where your body drives the colour (left hand height is red, right hand height is blue, mouth open is green). Built and tested in one afternoon, December 7, 2026, at the Bok Center Learning Lab (Harvard), as a reference for anyone in the LL who wants to light something from code.

Everything here runs locally on a Mac with the cable plugged in. Nothing is deployed.

## The hardware we used

| Part | What it is | Notes |
|---|---|---|
| DSD TECH SH-RS09B | USB-to-DMX cable, 10 ft, 3-pin female XLR, about $18 | FTDI chip. **Identifies itself as "DMX USB PRO"** (see below). Shows up on macOS as `/dev/cu.usbserial-<serial>` with no driver install. Its green LED blinks whether or not data is flowing, so it tells you nothing. |
| U'King ZQ01082 | 36W RGB LED par (36 LEDs, sold in packs as "7 channel") | DMX In is the male 3-pin socket. DMX mode is the **`d001`** display setting. |
| Chauvet Obey 40 | hardware DMX controller | Optional. A DMX line has one controller, so the cable **replaces** the Obey; it does not plug into it. |

## The one thing to know: this cable is a "Pro" widget, not "Open DMX"

There are two kinds of USB-DMX interface, and they need different software:

- **Open DMX** (the classic $20 FTDI cable): just a USB serial chip. The computer has to make the DMX signal itself: hold the line low for a break, then send 513 bytes at 250,000 baud, 8N2, about 30 times a second, forever.
- **DMX USB Pro style** (Enttec Pro and its clones): has its own microcontroller that makes the DMX signal and **keeps repeating the last frame it was given**. The computer sends it short packets over USB serial, at any baud rate:

```
0x7E  0x06  len_lo  len_hi  0x00  ch1 ch2 … chN  0xE7
start label  length (N+1)   start  channel values   end
      6 = "Output Only Send DMX"   code
```

The DSD TECH SH-RS09B we bought is listed and sold like an Open DMX cable, and we spent an hour sending it correctly timed raw DMX that the light never saw. It is a Pro-style widget: through libusb its USB product name reads `DMX USB PRO`, and when asked for its serial number in the Pro protocol (label 10: `7E 0A 00 00 E7`) it answers with a well-formed Pro packet. The moment we sent Pro packets, the light came on.

**If you have a different cable, run `dmx/identify.py` first.** It tells you which kind you have.

## Setting up the par (U'King ZQ01082)

1. Press **MENU** until the display shows **`d001`**, the DMX mode with start address 1, and press ENTER. The other codes are built-in programs and static colours (we saw `CC17`/`CC53` colour change, `PL01`, `Sd01`, `FL01`, `Soud` sound, and `r…`/`g…`/`b…` static colour). The light ships in a program mode (ours said `CC53`). In DMX mode with no signal, it goes dark.
2. Cable: computer → USB-DMX cable → the par's **DMX In** → (its DMX Out → the next par's DMX In → …).
3. Channel map, **confirmed** on our light:

| Channel (from the address) | Does |
|---|---|
| +0 | master dimmer (must be up for anything to show) |
| +1 | red |
| +2 | green |
| +3 | blue |
| +4, +5, +6 | not yet mapped (probably strobe, built-in program, program speed); use `/probe` to find out |

4. **Several pars:** give each its own address, 7 apart (`d001`, `d008`, `d015`, …), to control them separately. Pars at the same address always match.

Careful: two related 36-LED par manuals we found online (YeeSite and LaluceNatz) use `A001` for DMX and treat `d001` differently. On the ZQ01082 there is no `A` code; `d001` is DMX.

## Quick start

You need a Mac (Linux should work with a different port name), Chrome, [uv](https://docs.astral.sh/uv/) for the Python, and Node 22+ with pnpm for the app.

### From the terminal: `dmx/dmx.py`

```
cd dmx
uv run identify.py                 # which kind of cable is this?
uv run dmx.py info                 # port and the widget's serial number
uv run dmx.py color red            # the widget keeps showing it after the script exits
uv run dmx.py set 255 80 0 --dim 200
uv run dmx.py raw 1=255 2=255      # any channels; the rest go to 0
uv run dmx.py chase --secs 10 --step 0.4 --addr 1 8 15
uv run dmx.py off
```

`dmx.py` declares its own dependency (pyserial) in an inline script header, so `uv run` installs it in a throwaway environment.

### In the browser: `nextjs/`

```
cd nextjs
pnpm install
pnpm dev                           # http://localhost:3082
```

| Route | What it does |
|---|---|
| `/dmx` | **Your body drives the lights.** MediaPipe hand and face tracking on the webcam, in the tab: left hand height → red, right hand height → blue, mouth open (the `jawOpen` blendshape) → green. Sliders for the hand range, how wide the mouth opens for full green, smoothing, dimmer, and par addresses. |
| `/probe` | **Find out what each channel does.** Point a webcam at the light and drag a box around it. A sweep steps channels 5 to 7 through their range on white, measures colour, brightness and flicker in the box over 8 frames per step, and saves one labelled frame per step plus `summary.json` to `nextjs/_media/probe/<run>/` (gitignored). Manual sliders and snapshots too. |
| `/board.html` | A manual board: colour swatches, RGB and dimmer sliders, chase, blackout (key `b`), channels 5 to 7. |

The pages talk to the cable directly from Chrome with **Web Serial**: click Connect and choose **DMX USB PRO** in Chrome's list (not `cu.Bluetooth-Incoming-Port` or `cu.debug-console`). Web Serial needs Chrome or Edge and a page on `localhost`.

## Problems we hit, and what fixed them

1. **The light stayed dark for an hour: wrong protocol.** We assumed Open DMX and sent raw frames with breaks from the Mac. A Pro-style widget ignores those. Fix: Enttec Pro packets (above). How we found out: listing the device through libusb showed its name, `DMX USB PRO`.
2. **Installing the libraries.**
   - `pyserial` was not installed for the system Python (`ModuleNotFoundError: No module named 'serial'`). Rather than install it globally, we run scripts with **`uv run`**; the scripts declare their dependencies inline.
   - **`pyftdi` needs the libusb C library, which macOS does not ship.** Install it with **`brew install libusb`** (we got libusb 1.0.30 from Homebrew on Apple Silicon). After that, pyftdi found the cable with no extra settings. libusb is only needed to *identify* the cable (`identify.py`, step 1). Driving the light does not need it: the Pro protocol works over the plain serial port with macOS's built-in FTDI driver.
3. **Open DMX timing stalls on macOS** (only relevant if you do have an Open DMX cable). Making the break with pyserial's `break_condition` and then calling `flush()` sometimes blocked for seconds (one frame took 34 s) in Apple's FTDI driver, so frames arrived a few times a minute. Writing without `flush()` and sleeping the frame's wire time (513 × 44 µs ≈ 23 ms) instead gave a steady 35 frames a second. For serious Open DMX use, OLA (Open Lighting Architecture) or QLC+ handle this for you.
4. **The light's menu codes.** Generic manuals for similar pars disagree about `A001` and `d001`. On the ZQ01082, `d001` is DMX; the light was on a colour-change program (`CC53`) out of the box.
5. **MediaPipe "errors" in Next.js.** MediaPipe's WASM prints `INFO: Created TensorFlow Lite XNNPACK delegate for CPU.` through `console.error`, and the Next.js dev overlay shows it as a Console Error. It is harmless. `nextjs/lib/quiet-mediapipe.js` filters those INFO lines.
6. **Left and right hands.** MediaPipe labels handedness as if the image were mirrored (a selfie camera), so on a plain webcam frame its "Left" is the person's right hand. `/dmx` corrects for this and has a "swap hands" box in case your camera disagrees.
7. **One program at a time.** Only one program can hold the serial port: close the other tab (or stop `dmx.py`) before connecting. The widget keeps showing the last frame after a program lets go, so the pages send a blackout when you disconnect.

## Troubleshooting checklist

- `ls /dev/cu.usbserial*` shows the cable? If not, replug it.
- `uv run dmx/identify.py` says it speaks the Pro protocol?
- The par shows `d001` (or the address you chose), and the cable is in **DMX In**?
- Channel 1 (dimmer) is up? Red, green and blue alone do nothing with the dimmer at 0.
- Nothing else is holding the port (another tab, `dmx.py`, QLC+)?

## Layout

```
README.md
dmx/
  dmx.py          the command line (Enttec Pro packets over pyserial)
  identify.py     which kind of cable is this? (pyftdi + a Pro serial-number query)
nextjs/           Next.js 16 app, JavaScript, no other UI libraries
  lib/dmx.js      Web Serial + Pro packets + the par frame
  lib/quiet-mediapipe.js
  app/dmx/        MediaPipe hands and face → RGB
  app/probe/      webcam channel probe; app/api/probe saves to _media/probe/
  public/board.html
```

## Where to go next

- Map channels 5 to 7 with `/probe`, and update the table above.
- A small server that owns the cable (wrapping `dmx.py`'s `Widget` class in an HTTP endpoint), so a phone, Slack, or an agent can drive the lights without a browser tab.
- OLA or QLC+ for shows with many fixtures and cues.

Made by Marlon Kuzmick with Claude Code (Claude Opus 5.5), Bok Center Learning Lab, December 7, 2026.
