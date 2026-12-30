---
id: getting-started
title: Getting started — the screen layout
section: operate
order: 10
summary: How to read the title bar indicators and the left menu, plus the order to follow when installing.
keywords: [getting started, screen layout, title bar#titlebar, titlebar#titlebar, status indicators, left menu#sidebar, sidebar#sidebar, notifications#toasts, toasts#toasts, manual#manual, version#version-badge, install order#first-run]
---

# Getting started — the screen layout

**Animatronics Control Center** is a Windows program that shows the state of the store
devices at a glance and controls playback, power and operating hours. This page starts with
how the screen is divided.

## The screen has three parts {#layout}

| Where | Name | What it does |
|-------|------|--------------|
| Top | Title bar | On the left the program name, the version badge and the **Manual** button; on the right the status indicators and the **Stop all** button |
| Left | Menu | Moves between **Overview**, **Setup** and **Diagnostics** |
| Middle | Body | The content of the selected screen |

## Title bar {#titlebar}

The items below sit in the title bar, from left to right. The first two (the **version badge**
and the **Manual** button) sit right beside the program name; the rest are gathered at the right
end.

### Version badge {#version-badge}

The blue badge next to the program name shows the version you are running (for example
`v1.1.19`). Press the badge to open the [release notes](manual:app-settings#릴리즈-노트).
If the version cannot be read, it shows **Dev build**.

> [!SINCE 1.1.17]
> The version in the title bar and the release notes screen have been available since 1.1.17.

### Manual button {#manual-button}

The **Manual** button sits immediately to the right of the version badge. Pressing it opens this
manual. All the ways in are collected [below](#manual).

### Connection chip {#connection-chip}

This is the serial connection state. When connected it shows the port, like `COM3 connected`;
when not connected it shows **Disconnected**. Hover over the chip to see the baud rate. Press it to unfold the
**Connection status** panel, where you can connect or disconnect right away. For details, see
[Serial connection settings](manual:serial-connection#연결-패널).

Over a [direct cable](manual:serial-connection#유선-직결) the chip shows how the board is answering:
`COM3 checking board`, `COM3 board OK` or `COM3 no board`.

When a connection fails, the error text is shown in red to the right of the chip.

### Devices n/n · Errors n {#device-counts}

- **Devices 2/3** — 2 of the 3 devices in the list are responding.
- **Errors 0** — the number of devices reporting an error. It turns red when it is 1 or more.

### Server chip {#server-chip}

**Online** when this PC can talk to the store server, **Offline** when it cannot.
Press it to go to [Diagnostics › Connection status](manual:diagnostics-status).
If you press it while **Offline**, the server connection test runs automatically on that screen.

### Clock chip {#clock-chip}

Shows the time being sent to the devices. A grey dot means **Internet time synced**, a yellow
warning icon means **Using PC clock** (that wording appears when you hover over the chip). Press it to go
to [Diagnostics › Connection status](manual:diagnostics-status#시간-동기화); the
**Time sync status** card at the bottom of that screen spells out the same thing in text.

### Stop all {#stop-all-chip}

The red **Stop all** button. It stops every device found by the last **Scan devices** run, all at once.
[Stop all](manual:stop-all) covers it in detail.

## Left menu {#sidebar}

- **Overview** — the grid of device cards. Most daily work happens on this screen.
  → [Overview dashboard](manual:dashboard)
- **Setup** — four tabs: **Connection**, **Store & server**, **Operating hours** and **App**.
- **Diagnostics** — three tabs: **Connection status**, **Serial monitor** and **Server traffic**.

> [!NOTE]
> **Overview** stays selected in the left menu even while you are looking at a device detail
> screen. That is because device detail is a sub-screen you enter from **Overview**.

## Notifications at the bottom {#toasts}

Results and errors appear as notifications in a strip docked at the very bottom of the body. The strip does not
float over the page: while it shows, the body above shrinks to make room.

- A coloured bar on the left and an icon tell Info, Success, Warning and Error apart. Error notifications stay until
  you close them with the X button; the others disappear after a few seconds. They wait while the mouse is over them
  or focus is inside them.
- A notification with a button lets you take the next step straight from it.
- At most 3 notifications show at once when the window is 1280 px wide or more, 2 when it is narrower. Errors and
  warnings get a place first; the rest are counted in a **+N more** chip to the right of the last notification. The
  chip always stays inside the strip.
- The strip is at most 96 px high, or 160 px when the window is 1280×760 or larger. Anything beyond that scrolls
  inside the strip.

## How to open the manual {#manual}

There are three ways in.

- **The Manual button in the title bar** — opens the manual screen. On the left you get a
  **Search manual** field, an **Index** link and the full table of contents below them; opening a
  page adds that page's **On this page** list. On a narrow window the left pane folds behind a
  **Contents** button.
- **`F1`** — raises the help for the screen you are on as a small dialog. On a screen with no
  page of its own (the manual screen itself, for instance) it opens the manual home instead.
  `F1` does nothing while another dialog is open.
- **The ? (Help) button inside a screen** — raises the same dialog as `F1`. You will find it
  next to the heading on **Overview**, **Setup** and **Diagnostics**, at the right end of the tab
  row on **device detail**, and next to the **Release notes** heading. On **Setup**,
  **Diagnostics** and **device detail** it opens the page for the tab that is currently open.

The help dialog has **Open in manual** and **Close** buttons at the bottom.
**Open in manual** opens the same page full-size on the manual screen.
`Esc` closes it too.

## Order to follow on a first install {#first-run}

After installing on a new store PC, work through the steps below.

1. When the program starts, the **Backend API key** dialog appears. Enter the key and press **Save**.
   No key yet? Press **Start without API key** and enter it in the wizard in step 4.
   → [Store and server connection settings](manual:server-setup#api-키)
2. On **Setup › Connection**, set the COM port and baud rate, then connect.
   → [Serial connection settings](manual:serial-connection)
3. On **Overview**, run **Scan devices** to find the devices, then save the results to the saved list.
   → [Overview dashboard](manual:dashboard#장치-검색)
4. On **Setup › Store & server**, press **Connect to the store server** and finish the connection wizard
   (server → API key → store → this PC → link devices → review → register). If the store does not exist
   yet, create it in the wizard.
   → [Connection wizard](manual:server-setup#등록-마법사)
   Once registered, **Setup › App**'s country and time zone follow the store. If the store's time zone
   does not identify a region, they are left as they are and a notice under **Setup › App** asks you to
   pick the region.
   → [Store-based default](manual:app-settings#매장-기준)
5. On **Setup › Operating hours**, load the server schedule and send it to the devices.
   → [Operating hours sync](manual:operating-hours)
6. On **Diagnostics › Connection status**, run **Test connection** to confirm everything is healthy.
   → [Connection status and the server connection test](manual:diagnostics-status#서버-연결-테스트)
