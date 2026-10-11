---
id: device-detail
title: Device detail — Overview
section: operate
order: 30
summary: The header of a single device, its four tabs, and the motion playback controls.
keywords: [device detail, play, pause, stop, repeat play#반복-재생, motion control#모션-제어, timeline#모션-제어, file information#파일-정보, tabs#탭, com, relay]
screens: [device/overview]
---

# Device detail — Overview

Pressing a card on **Overview** opens the detail screen for that one device.
The tab that opens first is **Overview**.

## Header {#머리글}

A single line at the top of the screen gathers the summary for that device.

- Left arrow — goes back to **Overview**.
- **‹** / **›** — moves to the previous / next device in the list, keeping the tab you were on.
  Disabled at either end.
- The 3-digit ID, the device name, and the status in large text (**No response** / **Error** /
  **Playing** / **Paused** / **Stopped** / **Unknown**)
- Three badges on the right
  - **Com** — **Connected** or **Disconnected**
  - **Relay** — `ON` or `OFF`
  - **Play** — **Playing** / **Paused** / **Stopped**

## The four tabs {#탭}

| Tab | What it does |
|-----|--------------|
| **Overview** | Motion playback controls and file information (this page) |
| **Power** | Power relay ON/OFF → [Power tab](manual:device-power) |
| **Files** | Sending and receiving motion files, editing device files → [Files tab](manual:device-files) |
| **Inspect** | Motor status and device information → [Inspect tab](manual:device-inspect) |

The **?** (**Help**) button at the right end of the tab row raises the help for the tab that is
currently open, and so does `F1`. Switch tabs and the help switches with it.

## File Information {#파일-정보}

A summary of the motion file currently on the device.

- **Total Duration** — `hh:mm:ss`
- **Data Points** — the number of motion data points
- **Created At** — `yyyy-MM-dd HH:mm:ss`

A value that could not be read shows as **Unavailable**.
The **Change file** button takes you to the **Files** tab.

## Motion Control {#모션-제어}

The horizontal bar docked at the bottom of the screen holds the playback controls. Its heading
is **Motion Control**, and the small text under it is the current playback state.

From left to right:

1. Red ■ button — **Stop**
2. Large ▶ button — **Play**. While playing it turns into ⏸ **Pause**.
3. ↻ button — **Repeat Play**
4. Timeline — current time on the left, total time on the right.

### Moving the position {#탐색}

Drag the timeline handle to move the playback position. While you drag, only the handle moves;
the position is sent to the device the moment you let go. From the keyboard you can use the
arrow keys, `Home`, `End`, `PageUp` and `PageDown`, and the position is sent the moment you
release the key.

### Repeat Play {#반복-재생}

Pressing the ↻ button starts repeat playback.

> [!NOTE]
> There is no command to turn repeat off on the device side. Pressing ↻ again only clears the
> button on screen — repeat playback that has already started does not stop. To stop it, press
> **Stop**.

> [!SINCE 1.1.11]
> Repeat Play is available from 1.1.11.
