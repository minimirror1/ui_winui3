---
id: serial-connection
title: Serial connection settings
section: setup
order: 10
summary: Set the COM port and baud rate, and configure auto-connect, the scan range and the saved device list.
keywords: [connection, COM port, port, baud rate, 115200, auto-connect#연결-설정, scan range#스캔-범위, saved device list#저장-장치-목록, virtual mode#가상-모드, connection panel#연결-패널, link type#유선-직결, direct cable#유선-직결, virtual XBee#유선-직결, board not responding#유선-직결]
screens: [setup/connection]
---

# Serial connection settings

**Setup › Connection** is the screen for the serial (COM) connection between the PC and the
devices. It has three areas.

1. **Connection** — port, baud rate, auto-connect
2. **Scan range** — the ID range that the device scan on **Overview** uses
3. **Saved device list** — the list of devices that should be there

## Connection settings {#연결-설정}

- **COM port** — pick a port from the list. Under the label the current state shows as
  `COM3 connected · 115200bps` or **Disconnected**.
- **Connect** button — opens the **Connection status** panel with the chosen port filled in.
  The connection itself is made in that panel.
- **Baud rate** — the communication speed. It has to match the device setting. Usually `115200`.
- **Auto-connect previous port** — when this is on, the program attaches to the last port it
  connected to as it starts.

> [!NOTE]
> When **Auto-connect previous port** connects successfully, one device scan is also run
> automatically with the saved **Scan range**. Pressing **Connect** by hand does not scan.

> [!SINCE 1.1.8]
> Auto-connecting to the previous port has been available since 1.1.8.

## Connection panel {#연결-패널}

Connecting and disconnecting is done in one place: the **Connection status** panel that opens
when you press the connection chip in the title bar. The **Connect** button on
**Setup › Connection** and the **Open connection panel** button on
**Diagnostics › Connection status** all open the same panel.

1. Pick a port under **COM port**. If the list is empty, press ↻ (**Refresh ports**).
2. To use a path that is not in the list, type it in **Manual port path**.
   A value typed there takes priority.
3. Recently used ports stay below as small buttons (up to 5). Press one to pick it right away.
4. Check the **Link type** and the **Baud rate**. Change the **Link type** only when you connect to
   a board directly by cable → [Direct cable](#유선-직결)
5. Press **Connect**. Once connected the button turns into **Disconnect**.

If the connection fails, the cause is shown verbatim in red at the bottom of the panel.
→ [Troubleshooting FAQ](manual:faq#포트-열기-실패)

### Direct cable (virtual XBee) {#유선-직결}

This connects the PC to a single board 1:1 with a USB-UART cable, without XBee modules. Connect only
one board to a cable.

In the **Connection status** panel, choose **XBee radio** or **Direct cable (virtual XBee)** under
**Link type**, then press **Connect**. A change made while connected does not affect the current
connection; it applies from the next connection. To apply it now, press **Disconnect**, change it and
press **Connect** again.

With a direct cable, "connected" only means that **the port is open**. The connection succeeds even
when the board is powered off or wired wrongly. So a successful connection is announced as
**Cable opened on COM3**, and whether the board answers is shown separately.

| Panel · **Setup › Connection** · **Diagnostics › Connection status** | Connection chip in the title bar | Meaning |
|------|------|----|
| **Cable open · checking board** | **COM3 checking board** | No answer from the board has been checked yet. |
| **Cable open · board responding** | **COM3 board OK** | The board answers. |
| **Cable open · board not responding** | **COM3 no board** (red) | The port is open but the board does not answer. |

- The board is checked every 3 seconds. A board that had been answering turns **not responding** after
  two checks in a row without an answer.
- The port stays open while the board does not answer. Once the power or the wiring is fixed, it turns
  to **board responding** without reconnecting.
- If **board not responding** persists, check the board's power, the cable wiring and the **Baud rate**.
- The **Link type** of a successful connection is saved. **Auto-connect previous port** uses the same
  one when it connects again.
- **Scan devices** first asks the board on the cable for its ID. If the board answers, it is found
  regardless of the **Scan range** and the scan ends. If not, the range is scanned one ID at a time, as
  with XBee radio.

### Virtual mode {#가상-모드}

Turn **Virtual mode** on to exercise the program against virtual devices without any real
hardware (*Enable virtual device simulation*). While it is on, the **COM port**,
**Link type** and **Baud rate** pickers are disabled.

> [!WARNING]
> In virtual mode nothing is sent to real devices. Leave it off while the store is operating.

## Scan range {#스캔-범위}

This is the ID range that **Scan devices** on **Overview** uses by default. Enter it in the two
fields, **Start ID** and **End ID**. Values are clamped to 1–254, and if the start is greater
than the end the two are swapped automatically. The values are saved when the field loses focus.

> [!NOTE]
> Device IDs are **1–254** everywhere — here, in the **Scan devices** dialog and in the saved
> list. 0 is this PC's own ID and 255 reaches every device at once, so neither can be a device's
> ID. → [Overview dashboard](manual:dashboard#장치-검색)

> [!TIP]
> If a device in the saved list is reported as "missing" even though it is running fine, its ID
> may be outside this range. See the [Overview dashboard](manual:dashboard#누락-장치).

## Saved device list {#저장-장치-목록}

This is the list of devices that should be present in this store. The card shows how many
devices are saved and when, or **No saved list** if there is none yet.

- **Edit saved list** — opens the editor. It works the same as
  [the saved list on the Overview dashboard](manual:dashboard#저장-목록).
- **Open saved file** — opens the file the list is stored in from Windows.

> [!TIP]
> Once you have a saved list, the **Overview** screen tells you when a device stops answering,
> with a dashed card and a yellow notice. Without the list you cannot tell "a device that is not
> there" from "a device that is switched off".
