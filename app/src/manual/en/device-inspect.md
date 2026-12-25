---
id: device-inspect
title: Device detail — Inspect tab
section: operate
order: 30
parent: device-detail
summary: See the status and position of each motor, and check the device address, firmware version and PING statistics, and test what the firmware implements.
keywords: [inspect, motors#모터-그리드, polling#폴링, interval, motor position#모터-그리드, address#장치-정보, firmware version#장치-정보, protocol version#장치-정보, device kind#장치-정보, XBee, PING statistics#ping-통계, PING success rate#ping-통계, reset statistics#ping-통계, compliance test#구현도-검사, firmware test#구현도-검사, mock suspected#검사-결과]
screens: [device/inspect]
---

# Device detail — Inspect tab

The **Inspect** tab is where you check the inside of a device. It holds the motor status, the
device identification, the PING statistics and the firmware protocol compliance test.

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
- **Protocol version** — the version of the communication protocol the device uses, `0.0.0.0` format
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

## Firmware protocol compliance test {#구현도-검사}

The **Firmware protocol compliance test** card under **PING statistics** asks the device about every
command and tabulates what the firmware implements. The card says **Asks the device about every command
and reports what is implemented. Motor moves, motion playback, power, reboot and error clear are never
executed.**

### Running the test {#검사-실행}

1. Turn on the **Write-and-restore test** switch if you need it. It is off at first.
   → [Write-and-restore test](#쓰기-후-복원)
2. Press **Run test**. The progress bar shows the command being tested and how far the test has got.
3. To stop, press **Cancel test**. If a write request has already been sent, its read-back or closing
   request is still sent before the test stops. A cancelled test shows
   **Cancelled: these are the results up to that point.**

- Motor status updates ([polling](#폴링)) are paused while the test runs.
- The test goes on if you switch to another tab or screen, and the result is there when you come back.
  Only the latest result is kept, and only while the program is running: starting a new test clears it,
  and closing the program loses it.
- Only one device can be tested at a time. If you open another device during a test, you are told which
  device is being tested and **Run test** is unavailable.

### What is sent {#검사-안전}

The default test is built not to change anything stored.

- A PING goes first (up to 3 times if unanswered). If none is answered, nothing else is sent and you see
  **No PING reply before the test. Check the connection and run it again.**
- Read commands are sent as real requests.
- Commands that change state get only a **request of the wrong length**, to see that the device refuses
  it. Motor moves (`MOVE`), motion playback (`MOTION_CTRL`), power (`POWER_CTRL`) and reboot
  (`REBOOT`) are never executed. `REBOOT` is sent 1 byte, `0x00`, never an empty request.

### Write-and-restore test {#쓰기-후-복원}

With the switch on, the write commands are exercised for real. The screen says **Rewrites one file and
the operating hours with exactly what was read, and makes a new test upload fail on purpose to see it
deleted. Losing power during the test can damage a file.**

- One file and the operating hours are rewritten with identical content, then read back and compared.
- A new test file (`Motion/CTxxxxxx.TXT`) is uploaded with a deliberately wrong CRC, and the file list is
  checked to see that it was deleted.
- The resume command (`WRITE_FILE_RESUME`) is only queried (Query).
- A command whose prerequisites are missing is skipped, for example when no operating hours are stored,
  there is no file that can be rewritten as it is, a motion file is being transferred, or the device
  holds a partly received file. The reason is shown under **Evidence**.

> [!WARNING]
> Losing power during the test can damage a file. Turn this on only when the power is stable. If a notice
> says the test file was left, or that its deletion could not be confirmed, check the
> [Files tab](manual:device-files#장치-파일-고급).

### Reading the results {#검사-결과}

Above the table are the target (**Virtual device (built into ACC)** · **VD virtual device** ·
**Board (STM32)** · **Device kind unknown**), the firmware and protocol versions, and the time of the
test (**Tested at**). Testing a virtual device also shows **Virtual device built into ACC: this is not a
test of any firmware.** or **Results from the VD virtual device, not a real board.**

The columns are **Command** · **Verdict** · **Confidence** · **Evidence**. **Show evidence** unfolds the
reasons, the requests and responses (hex) and how long each took.

| Verdict | Meaning |
|------|----|
| **Behaviour confirmed** | A cross-check passed, such as matching sizes and CRCs or motor values changing with time. |
| **Mock suspected** | The values match a virtual device's defaults, or the answers contradict each other (for example, altered content is also reported as matching). |
| **Responds, source unverified** | A well-formed, plausible answer, but there is no telling whether it comes from real hardware. |
| **App not implemented** | The command is recognised, but a valid request is answered with a failure (unknown error or file not found). |
| **Handler present only** | A request of the wrong length was refused. A handler exists, but its real behaviour was not checked. |
| **Missing** | The device answered that it does not know the command. |
| **Spec mismatch** | The length, layout or content of the answer differs from the specification, a wrong request was accepted, rewritten content changed, or the test file was left behind. |
| **Delivered, no answer** | The request was delivered and PING is answered, but this command is not. |
| **Link problem** | No verdict: PING stopped, the port failed, or the request was not delivered. |
| **Not tested** | Not checked, because it is unsafe or a prerequisite is missing. |
| **Cancelled** | The test was cancelled before this command was finished. |

**Confidence** is one of **High** · **Medium** · **Low** · **None**, and shows how strongly the evidence
supports the verdict. **None** means no verdict was reached for that command.

- The built-in virtual device and VD start with seed data, so they often show **Mock suspected**. This is
  intended.
- A mock that returns plausible, consistent values cannot be told apart by its behaviour, and stays
  **Responds, source unverified**.
- The results of this test have not yet been confirmed on a real board (XBee radio or direct cable).

### Saving and history {#검사-저장}

**Save as CSV** writes one line per command; **Save as JSON** writes the whole result, including every
request and response. Running the test is recorded in the
[operation history](manual:diagnostics-status#조작-이력) as **Firmware compliance test**.

## Jumping to the serial monitor {#시리얼-모니터-링크}

The **View in serial monitor** link at the bottom of the tab takes you to the
[Serial monitor](manual:serial-monitor). Use it when you need to see which packets the device is
actually exchanging.
