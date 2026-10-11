---
id: stop-all
title: Stop All
section: operate
order: 10
parent: getting-started
summary: Stops every device at once. The Esc key opens it too.
keywords: [stop all, emergency stop, halt, stop, Esc, shortcut, stop everything]
---

# Stop All

The red **Stop All** button at the right of the title bar sends a stop command to every device
currently in the **Overview** list. You can use it from any screen.

## How to use it {#how-to}

1. Press **Stop All**. Or press `Esc` on the keyboard.
2. The **Confirm Stop All** dialog appears.
   It reads: *This immediately stops motion on every connected device. Continue?*
3. Press **Stop**. To back out, press **Cancel**.
4. When it finishes, the result appears as a notification. For example: **Succeeded 3 / Failed 0**

If some devices failed, the notification lists their IDs.
For example: **Succeeded 2 / Failed 1 (device 003)**

## What it stops and what it does not {#scope}

- What it stops: **motion playback** on each device in the list. Devices are stopped one after another.
- What it does not stop: **power**. The power relay is left alone.
  If you need to cut power, do it per device from the [Power tab](manual:device-power).

> [!WARNING]
> Devices that are not in the list are not stopped. The **Overview** list is built from the last
> **Scan Devices** result and the saved list. To be sure every device in the store stops, first
> check that they are all in the
> [saved device list](manual:serial-connection#저장-장치-목록).

## How the Esc key behaves {#esc}

`Esc` only raises **Confirm Stop All** when no dialog is open.
If another dialog (for example **Scan Devices**) is open, `Esc` closes that dialog instead.
Press `Esc` once more after closing it and the confirmation dialog opens.
