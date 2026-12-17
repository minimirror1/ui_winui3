---
id: device-detail
title: Device detail — Playback
section: operate
order: 30
summary: The header of a single device, its five tabs, and the motion playback controls.
keywords: [device detail, device name#머리글, play, pause, stop, repeat playback#반복-재생, motion control#모션-제어, timeline#모션-제어, file information#파일-정보, tabs#탭, comms, relay]
screens: [device/overview]
---

# Device detail — Playback

Pressing a card on **Overview** opens the detail screen for that one device.
The tab that opens first is **Playback**.

## Header {#머리글}

A single line at the top of the screen gathers the summary for that device.

- Left arrow — goes back to **Overview**.
- **‹** / **›** — moves to the previous / next device in the list, keeping the tab you were on.
  Disabled at either end.
- The 3-digit ID, the device name, and the status in large text (**No response** / **Error** /
  **Playing** / **Paused** / **Stopped** / **Unknown**)
  - The device name follows the same rule as the **Overview** cards: the saved-list name first,
    then the name of the server object linked to the device, and otherwise "Device …"
    (for example **Device 3**). → [Reading a card](manual:dashboard#카드-읽기)
- Three badges on the right
  - **Comms** — **Connected** or **Disconnected**
  - **Relay** — `ON` or `OFF`
  - **Play** — **Playing** / **Paused** / **Stopped**

## The five tabs {#탭}

| Tab | What it does |
|-----|--------------|
| **Playback** | Motion playback controls and file information (this page) |
| **Power** | Power relay ON/OFF → [Power tab](manual:device-power) |
| **Files** | Opening and editing the settings files on the device → [Files tab](manual:device-files#장치-파일-고급) |
| **Motion files** | Sending and receiving motion files, transfer progress → [Motion files tab](manual:device-files#모션-파일) |
| **Inspect** | Motor status and device information → [Inspect tab](manual:device-inspect) |

The **?** (**Help**) button at the right end of the tab row opens the help for the tab that is
currently open, and so does `F1`. Switch tabs and the help switches with it. **Files** and
**Motion files** open their own part of the same page.

From the keyboard, `1`–`5` open the **Playback** · **Power** · **Files** · **Motion files** · **Inspect** tabs in
order, and `[` / `]` move to the previous / next device like the header's **‹** / **›** (nothing
happens at either end). They do nothing while the cursor is in an input field or a dialog is open.

## File information {#파일-정보}

A summary of the motion file currently on the device.

- **Total duration** — `hh:mm:ss`
- **Data points** — the number of motion data points
- **Created** — `yyyy-MM-dd HH:mm:ss`

A value that could not be read shows as **Unknown**.
The **Change file** button takes you to the **Motion files** tab.

## Motion control {#모션-제어}

The horizontal bar docked at the bottom of the screen holds the playback controls. Its heading
is **Motion control**, and the small text under it is the current playback state.

From left to right:

1. Red ■ button — **Stop**
2. Large ▶ button — **Play**. While playing it turns into ⏸ **Pause**.
3. ↻ button — **Repeat playback**
4. Timeline — current time on the left, total time on the right.

### Moving the position {#탐색}

Drag the timeline handle to move the playback position. While you drag, only the handle moves;
the position is sent to the device the moment you let go. From the keyboard you can use the
arrow keys, `Home`, `End`, `PageUp` and `PageDown`, and the position is sent the moment you
release the key.

### Repeat playback {#반복-재생}

Pressing the ↻ button starts repeat playback.

> [!NOTE]
> There is no command to turn repeat off on the device side. Pressing ↻ again only clears the
> button on screen — repeat playback that has already started does not stop. To stop it, press
> **Stop**.

> [!SINCE 1.1.11]
> Repeat playback is available from 1.1.11.
