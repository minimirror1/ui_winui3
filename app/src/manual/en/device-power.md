---
id: device-power
title: Device detail — Power tab
section: operate
order: 10
parent: device-detail
summary: Slide the safety lock open and switch the power relay ON/OFF. You also clear the error state here.
since: 1.1.9
keywords: [power, relay, safety lock#안전-잠금, slide to unlock#안전-잠금, slider#안전-잠금, auto-lock#자동-잠금, apply power, cut power, clear error#오류-상태, reset error#오류-상태]
screens: [device/power]
---

# Device detail — Power tab

The **Power** tab is where you switch the device's power relay on and off directly.
A **safety lock** guards it so a stray click cannot cut power to the device.

> [!WARNING]
> The relay directly cuts or supplies device power. Avoid switching OFF during motion playback,
> and verify load safety before switching ON.

## What is on the screen {#화면-구성}

The heading is **Power Relay**. The lock state is shown in two places with different wording, so
keep track of which one you are reading.

**The badge at the right end of the heading** — the current lock state, in one phrase.

| Badge | Meaning |
|-------|---------|
| ● Safety lock | Locked (the default). |
| ● Control enabled | The lock is open. |

**The title of the safety-control area on the right** — the same state next to a padlock icon,
with an explanation.

- While locked — **Safety Lock (default)** / *Disabled to prevent accidental clicks*
- While open — **Relay Control Active** / *Re-locks automatically 15s after an action*

The text inside the slider bar below it also changes: **▶ Slide to unlock relay** while locked,
**Relay Control Active** once it is open.

The status area on the left shows **Current status** and, under the **Main Power** label, `ON`
or `OFF` in large text, with **Load** and **Status** below it.

> [!NOTE]
> Measured values such as voltage, current, power and cycles are not shown. The current
> protocol has no command to ask the device for them.

## Opening the safety lock {#안전-잠금}

1. **Drag** the handle of the rounded bar labelled **▶ Slide to unlock relay** all the way to the end.
2. Let go at the end and the lock opens. The heading badge changes to **● Control enabled**, and
   the safety-control title and the text inside the bar change to **Relay Control Active**.
3. If you let go before the end, the handle snaps back and the lock stays closed.

> [!NOTE]
> You have to **drag** this with the mouse or by touch. A single click or the keyboard will not
> open it — a safety guard that one keypress could open would be pointless.
> If the window loses focus while you drag, the handle snaps back to the start.

## 15-second auto-lock {#자동-잠금}

Once the lock is open, an **Auto-lock in {N}s** hint appears and the bar shrinks.

- After 15 seconds it locks itself again.
- A successful power action restarts the 15 seconds from the beginning.
- Leaving the **Power** tab or moving to another device locks it immediately.

A command sent after the time has run out is rejected and never reaches the device.
Slide the lock open again and act within 15 seconds.

## Switching power on / off {#전원-조작}

There are two buttons: **Cut Power (OFF)** on the left and **Apply Power (ON)** on the right.

- **Cut Power (OFF)** — only available while the lock is open and the current state is `ON`.
- **Apply Power (ON)** — only available while the lock is open and the current state is `OFF`.

In other words, the button for the state you are already in is always disabled.
If a command is rejected, the reason appears in red under the button.

## Clearing the error state {#오류-상태}

The **Error status** box further down shows the current state.

- **Normal** — *No error is currently reported.*
- **Error detected** — *The device reported an error state.*

**Clear error** clears the error state on the device. It is disabled when there is no error.

> [!SINCE 1.1.14]
> The error state display and the **Clear error** button exist from 1.1.14.

> [!TIP]
> The cause of the error may be on the motor side. Check which motor is `Error` first on the
> [Inspect tab](manual:device-inspect#모터-그리드).
