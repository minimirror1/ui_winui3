---
id: device-inspect
title: Device detail — Inspect tab
section: operate
order: 30
parent: device-detail
summary: See the status and position of each motor, and check the device address, firmware version and PING statistics.
keywords: [inspect, motors#모터-그리드, polling#폴링, interval, motor position#모터-그리드, address#장치-정보, firmware version#장치-정보, communication library version#장치-정보, device kind#장치-정보, XBee, PING statistics#ping-통계, PING success rate#ping-통계, reset statistics#ping-통계]
screens: [device/inspect]
---

# Device detail — Inspect tab

The **Inspect** tab is where you check the inside of a device. It holds the motor status, the
device identification and the PING statistics.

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

A single line under the motor grid holds the device identification.

- **Address** — the device's communication address (hexadecimal)
- **Firmware version** — `0.0.0.0` format
- **Communication library version** — the version of the communication library in the device, `0.0.0.0` format
- **Device kind** — **STM32 device** or **VD virtual device**; a kind the program does not know shows as **Unknown (0x..)**
- ↻ button (**Refresh versions**) — asks for the versions again.

The versions are read once when you open device detail. They are not polled again.
If the device does not answer they show as **—**, and hovering over the value shows why.
Devices without this command always show **—**, with the reason **Unsupported CMD (0x07). …**.

> [!SINCE 1.1.18]
> The firmware version is shown from 1.1.18.

## PING statistics {#ping-통계}

The **PING statistics** card under the device information shows how often this device answered the
[periodic PING](manual:advanced-settings#주기-ping).

- **Success rate** — the share of sent PINGs that were answered. It shows one decimal place, rounded down, and
  reads 100% only when every PING was answered. It shows **—** when no PING has been sent.
- **Answered / sent** — the number of answered and sent PINGs.
- **N missed in a row** — appears only while there are unanswered PINGs since the last answer.
- **Reset statistics** — sets this device's answered and sent counts to 0. The run of misses stays, so a silent
  device does not turn into a connected one. It is unavailable when no PING has been sent.

Only the periodic PING counts toward the rate. Other queries such as a device scan are not counted; an answer to
one only sets the run of misses back to 0. The answered and sent counts are saved on this PC, so they carry over
when the program restarts. They are saved every 5 minutes if something changed, and when the program closes.
The run of misses is not saved.

> [!SINCE 1.1.20]
> **PING statistics** are available from 1.1.20.

## Jumping to the serial monitor {#시리얼-모니터-링크}

The **View in serial monitor** link at the bottom of the tab takes you to the
[Serial monitor](manual:serial-monitor). Use it when you need to see which packets the device is
actually exchanging.
