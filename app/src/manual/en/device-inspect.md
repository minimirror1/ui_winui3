---
id: device-inspect
title: Device detail — Inspect tab
section: operate
order: 30
parent: device-detail
summary: See the status and position of each motor, and check the device address and firmware version.
keywords: [inspect, motors#모터-그리드, polling#폴링, interval, motor position#모터-그리드, address#장치-정보, firmware version#장치-정보, protocol version#장치-정보, XBee]
screens: [device/inspect]
---

# Device detail — Inspect tab

The **Inspect** tab is where you check the inside of a device. It holds the motor status and the
device identification.

## Motor grid {#모터-그리드}

The heading is **Motors**, and the round badge beside it is the motor count. The small text
under it is the result of the last read.

One motor tile is one motor.

- The color of the strip on the left and the badge on the right are the status: `OK` or `Error`.
- The motor number, the motor type and the `Position` value are shown.
- A tile with an error also shows the cause, e.g. **Cause: Overload**.
- **Motors with an error move to the front of the list.**

### Moving a motor {#모터-이동}

The sliders are locked until you turn on the **Manual motor control** switch above the tiles.
The switch turns itself off again whenever you leave the Inspect tab or open another device.

Once it is on, drag the slider on a tile to move that motor.
While you drag, only the handle moves; the value is sent to the device the moment you let go.
From the keyboard, the arrow keys, `Home`, `End`, `PageUp` and `PageDown` only move the handle;
press `Enter` to send the value. Moving focus away without `Enter` discards the change.

> [!WARNING]
> Moving a motor directly moves the real structure. Check first that there are no people or
> obstacles nearby.

### Polling {#폴링}

- Turn the **Polling** switch on to re-read the motor status periodically.
- Pick the interval in **Interval (ms)**: 250 · 500 · 1000 · 2000 · 5000.
  It cannot be changed while polling is off.
- **Refresh** re-reads once.

> [!NOTE]
> Polling only runs while the **Inspect** tab is open. It stops when you move to another tab.

## Device information {#장치-정보}

A single line at the bottom of the tab holds the device identification.

- **Address** — the device's communication address (hexadecimal)
- **Firmware version** — `0.0.0.0` format
- **XBee protocol version** — `0.0.0.0` format
- ↻ button (**Refresh versions**) — asks for the versions again.

The versions are read once when you open device detail. They are not polled again.
If the device does not answer they show as **—**, and hovering over the value shows why.
Older boards without this command always show **—**.

> [!SINCE 1.1.18]
> The firmware version and the XBee protocol version are shown from 1.1.18.

## Jumping to the serial monitor {#시리얼-모니터-링크}

The **View in serial monitor** link at the bottom of the tab takes you to the
[Serial monitor](manual:serial-monitor). Use it when you need to see which packets the device is
actually exchanging.
