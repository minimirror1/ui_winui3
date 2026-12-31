---
id: serial-monitor
title: Serial monitor
section: troubleshoot
order: 20
summary: See what was really exchanged with the devices, filter it, and copy it to pass on.
keywords: [serial monitor, traffic, packets#패킷-탭, Tx, Rx, filter#도구-모음, search#도구-모음, save#도구-모음, copy all#도구-모음, raw data#원시-데이터-com, Raw, new window#도구-모음]
screens: [diagnostics/serial]
---

# Serial monitor

**Diagnostics › Serial monitor** shows exactly what the PC and the devices exchanged.
Use it to check situations like "I sent a command but the device is not reacting".

Clicking the [progress row](manual:getting-started#sidebar-traffic) in the left menu also opens this screen.
A motion file's progress row opens that device's **Motion files** tab instead.

> [!SINCE 1.1.9]
> The status bar, the direction and device filters, and the time / direction / byte-count columns
> are available from 1.1.9.

## Toolbar {#도구-모음}

The toolbar at the top is split into three groups.

**Playback**

- **Pause** / **Resume** — stops the screen from updating. Recording itself continues.
- **Clear** — clears every record.
- **Auto-scroll on** / **Auto-scroll off** — whether the view follows new lines as they arrive.

**View**

- **Filter** — **All** / **Tx** / **Rx**
- **Search** field — type text and press `Enter` to go to the next match, `Shift+Enter` for the
  previous one. The **Previous** · **Next** buttons do the same.

**Shortcuts**

- `P` — **Pause** / **Resume**
- `Alt+L` — **Clear** (clears straight away, no confirmation; not `Ctrl+L`, which the web view
  uses for its address bar)
- `Ctrl+F` — moves to the **Search** field and selects its text.
- `F3` / `Shift+F3` — goes to the next / previous match.

`P` and `Alt+L` do nothing while the cursor is in an input field. None of the four work while a dialog is open.

**Export**

- **Copy selected** — only the rows you picked, to the clipboard. Disabled when nothing is picked.
- **Copy all** — every row currently visible, to the clipboard.
- **Save** — saves as a `.log` file.
- **Open in new window** — opens a separate window with just the monitor in it. If one is
  already open, that window comes to the front.

> [!TIP]
> When asking for support, press **Pause** to freeze the screen first, then use **Copy all** or
> **Save**.

## The three tabs {#탭}

### Serial {#시리얼}

Time, direction, byte count and content stack up one line at a time.
With no records it reads **No traffic recorded yet.**

### Packets {#패킷-탭}

The same traffic, decoded packet by packet. There are six filters at the top.

- **Direction** — **All** / **↑ Tx** / **↓ Rx**
- **Source ID** · **Target ID** — narrow by device ID.
- **Command** — narrow by command type.
- **Status** — `All` / `OK` / `Error`
- **Errors only** — turn it on to keep only error packets.

At the far left you also get the **Parse errors:** count.

Pick a row and the **Decoded** form (field by field) and the **Raw bytes** (hexadecimal) appear
on the right. Until you pick one it reads **Select a packet to see its decoded form.**

### Raw data (COM) {#원시-데이터-com}

The tab that records every frame actually written to and read from the COM port.

> **Records the full frames actually written to and read from the COM port, only while this switch is on.**

With the switch on it reads **Raw capture on**, with it off, **Raw capture off**.

> [!NOTE]
> It is off by default. It produces a lot of data, so turn it on only when you need it and turn
> it off again once you are done.

## Status bar {#상태-표시줄}

A single line at the bottom of the screen.

- `TX` / `RX` / `Total` — bytes sent, bytes received, and the sum
- **Clear counts** — resets just those three numbers to 0. The list above is not cleared.
- To the right of it you get **Live** (green dot) or **● Paused**.
