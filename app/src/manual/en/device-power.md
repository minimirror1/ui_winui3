---
id: device-power
title: Device detail — Power tab
section: operate
order: 10
parent: device-detail
summary: Slide the safety lock open and switch the power relay ON/OFF. You also reboot the MCU and clear the error state here.
since: 1.1.9
keywords: [power, relay, safety lock#안전-잠금, slide to unlock#안전-잠금, slider#안전-잠금, auto-lock#자동-잠금, apply power, cut power, MCU reboot#mcu-재부팅, controller reboot#mcu-재부팅, clear error#오류-상태, reset error#오류-상태]
screens: [device/power]
---

# Device detail — Power tab

The **Power** tab is where you switch the device's power relay on and off directly.
A **safety lock** guards it so a stray click cannot cut power to the device.

> [!WARNING]
> The relay directly cuts or supplies device power. Avoid switching OFF during motion playback,
> and verify load safety before switching ON.

## What is on the screen {#화면-구성}

The heading is **Power relay**. The lock state is shown in two places with different wording, so
keep track of which one you are reading.

**The badge at the right end of the heading** — the current lock state, in one phrase.

| Badge | Meaning |
|-------|---------|
| ● Safety lock | Locked (the default). |
| ● Control enabled | The lock is open. |

**The title of the safety-control area on the right** — the same state next to a padlock icon,
with an explanation.

- While locked — **Safety lock (default)** / *Disabled to prevent accidental clicks*
- While open — **Relay control enabled** / *Re-locks automatically 15s after an action*

The text inside the slider bar below it also changes: **▶ Slide to unlock relay** while locked,
**Relay control enabled** once it is open.

The status area on the left shows **Current status** and, under the **Main power** label,
**Power ON** or **Power OFF** in large text.

> [!NOTE]
> Measured values such as voltage, current, power and cycles are not shown. The current
> protocol has no command to ask the device for them.

## Opening the safety lock {#안전-잠금}

1. **Drag** the handle of the rounded bar labelled **▶ Slide to unlock relay** all the way to the end.
2. Let go at the end and the lock opens. The heading badge changes to **● Control enabled**, and
   the safety-control title and the text inside the bar change to **Relay control enabled**.
3. If you let go before the end, the handle snaps back and the lock stays closed.

> [!NOTE]
> You have to **drag** this with the mouse or by touch. A single click or the keyboard will not
> open it — a safety guard that one keypress could open would be pointless.
> If the window loses focus while you drag, the handle snaps back to the start.

## 15-second auto-lock {#자동-잠금}

Once the lock is open, an **Auto-lock in {N}s** hint appears and the bar shrinks.

- After 15 seconds it locks itself again.
- A successful power action restarts the 15 seconds from the beginning.
- Sending the **Reboot MCU** command locks it at once, even with time left.
- Leaving the **Power** tab or moving to another device locks it immediately.

A command sent after the time has run out is rejected and never reaches the device.
Slide the lock open again and act within 15 seconds.

## Switching power on / off {#전원-조작}

There are two buttons: **Cut power (OFF)** on the left and **Apply power (ON)** on the right.

- **Cut power (OFF)** — only available while the lock is open and the current state is `ON`.
- **Apply power (ON)** — only available while the lock is open and the current state is `OFF`.

In other words, the button for the state you are already in is always disabled.
If a command is rejected, the reason appears in red under the button.

## Rebooting the MCU {#mcu-재부팅}

The **MCU reboot (controller reboot)** box restarts only the device's controller board. It is not a
power reboot, which switches the power relay off and on.

> [!WARNING]
> The device does not respond while it reboots. A motion that is playing stops, and a file transfer
> in progress is cut off. Whether the power relay is on after the reboot depends on the device's
> firmware, so make sure the connected load is safe first.

1. [Open the safety lock](#안전-잠금).
2. Press **Reboot MCU**, check the device number in the dialog, and press **Reboot MCU** once more.
   The 15 seconds keep running while the dialog is open.
3. Once the device accepts the command, the app waits up to 30 seconds for it to respond again.

One unlock sends one reboot command. With no response the app does not send it again by itself:
if only the response was lost, the device would reboot twice.

| Result | Meaning |
|--------|---------|
| The device accepted the reboot command and is responding again. | All is well. |
| The device accepted the reboot command but didn't respond again within 30 seconds. | [Check the device](manual:troubleshooting#전원-재부팅-미확인). |
| Couldn't confirm that the device got the command. … | It may or may not have rebooted. [Check the device](manual:troubleshooting#전원-재부팅-미확인). |
| This device's firmware doesn't support MCU reboot. | The [firmware has to support it](manual:troubleshooting#전원-재부팅-미지원). |

If you move to another tab or device while waiting, the reboot goes on. The result is kept in the
[operation history](manual:diagnostics-status#조작-이력) as **MCU reboot**.

## Clearing the error state {#오류-상태}

The **Error status** box further down shows the current state.

- **Normal** — *No error is currently reported.*
- **Error detected** — *The device reported an error state.*

**Clear error** clears the error state on the device. It is disabled when there is no error.

> [!SINCE 1.1.14]
> The error state display and the **Clear error** button have been available since 1.1.14.

> [!TIP]
> The cause of the error may be on the motor side. Check which motor is `Error` first on the
> [Inspect tab](manual:device-inspect#모터-그리드).
