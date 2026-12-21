---
id: stop-all
title: Stop all
section: operate
order: 10
parent: getting-started
summary: Stops every scanned device at once. The Esc key opens it too.
keywords: [stop all, e-stop, emergency stop, halt, stop, Esc, shortcut, stop everything, no response#how-to, stop result#how-to]
---

# Stop all

The red **Stop all** button at the right of the title bar sends a stop command to every device
the last **Scan devices** run found. You can use it from any screen. **Stop all** and `Esc` are never
locked, even while the playback controls on the **Overview** cards are. → [Playback control lock](manual:dashboard#조작-잠금)

## How to use it {#how-to}

1. Press **Stop all**. Or press `Esc` on the keyboard (except while the cursor is in a field —
   see [How the Esc key behaves](#esc)).
2. The **Stop all devices?** dialog appears.
   It reads: *This immediately stops motion on every connected device. Continue?*
3. Press **Stop**. To back out, press **Cancel**.
4. When it finishes, the result appears as a notification. For example: **Stopped 3 device(s)**

A device that does not answer after the stop command (out of radio range, powered off, or a
communication error) is not counted as stopped, and the notification lists its ID.
For example: **Stopped 2; 1 didn't respond (device 03)**

## What it stops and what it does not {#scope}

- What it stops: **motion playback** on each device the last **Scan devices** run found.
  Devices are stopped one after another.
- What it does not stop: **power**. The power relay is left alone.
  If you need to cut power, do it per device from the [Power tab](manual:device-power).

> [!WARNING]
> **A device that was not found by the scan is not stopped.** What counts is the
> **scan result, not the saved list**. The dashed cards on **Overview** — devices that are in the
> saved list but were not found by the last scan — get no stop command, and adding a device to
> the saved list does not change that.
> To be sure every device in the store stops, run **Scan devices** until they are all found and
> then press **Stop all**. If a dashed card is still there, this button cannot stop that device.
> → [Missing devices](manual:dashboard#누락-장치)

## How the Esc key behaves {#esc}

`Esc` only opens the **Stop all devices?** dialog when no dialog is open, you are not typing in a field, and
no other key is held down.

- If another dialog is open (for example **Scan devices**, or the help dialog), `Esc` closes that
  dialog instead. Press `Esc` once more after closing it and the confirmation dialog opens.
- While the **Connection status** panel is open, `Esc` does nothing at all. That panel does not
  close on `Esc`, so click outside it once to dismiss it and then press `Esc`.
- While the **⋯** (**List actions**) menu is open, `Esc` only closes the menu.
- While the cursor is in a text box, a text area, or a drop-down list, `Esc` does not open
  **Stop all devices?**. This keeps an `Esc` pressed while typing from trying to stop the devices.
  If you need to stop all devices, click outside the field once or leave it with `Tab`, then press `Esc`.
- Holding `Ctrl`, `Alt`, `Shift` or `Windows` while pressing `Esc` (for example `Ctrl+Shift+Esc`)
  does not open **Stop all devices?** either. Press `Esc` on its own.
