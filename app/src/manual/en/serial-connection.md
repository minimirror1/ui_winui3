---
id: serial-connection
title: Serial connection settings
section: setup
order: 10
summary: Set the COM port and baud rate, and configure auto-connect, the scan range and the saved device list.
keywords: [connection, COM port, port, baud rate, 115200, auto-connect#연결-설정, scan range#스캔-범위, saved device list#저장-장치-목록, virtual mode#가상-모드, connection panel#연결-패널]
screens: [setup/connection]
---

# Serial connection settings

**Setup › Connection** is the screen for the serial (COM) connection between the PC and the
devices. It has three areas.

1. **Connection** — port, baud rate, auto-connect
2. **Scan Range** — the ID range that Scan Devices on **Overview** uses
3. **Saved device list** — the list of devices that should be there

## Connection settings {#연결-설정}

- **COM Port** — pick a port from the list. Under the label the current state shows as
  `COM3 · 115200bps` or **Disconnected**.
- **Connect** button — opens the **Connection status** panel with the chosen port filled in.
  The connection itself is made in that panel.
- **Baud Rate** — the communication speed. It has to match the device setting. Usually `115200`.
- **Auto-connect previous port** — when this is on, the program attaches to the last port it
  connected to as it starts.

> [!NOTE]
> When **Auto-connect previous port** connects successfully, one device scan is also run
> automatically with the saved **Scan Range**. Pressing **Connect** by hand does not scan.

> [!SINCE 1.1.8]
> Auto-connecting to the previous port exists from 1.1.8.

## Connection panel {#연결-패널}

Connecting and disconnecting is done in one place: the **Connection status** panel that opens
when you press the connection chip in the title bar. The **Connect** button on
**Setup › Connection** and the **Open connection panel** button on
**Diagnostics › Connection status** all open the same panel.

1. Pick a port under **COM Port**. If the list is empty, press ↻ (**Refresh Ports**).
2. To use a path that is not in the list, type it in **Manual port path**.
   A value typed there takes priority.
3. Recently used ports stay below as small buttons (up to 5). Press one to pick it right away.
4. Check the **Baud Rate**.
5. Press **Connect**. Once connected the button turns into **Disconnect**.

If the connection fails, the cause is shown verbatim in red at the bottom of the panel.
→ [Troubleshooting FAQ](manual:faq#포트-열기-실패)

### Virtual Mode {#가상-모드}

Turn **Virtual Mode** on to exercise the program against virtual devices without any real
hardware (*Enable virtual device simulation*). While it is on, the **COM Port** and
**Baud Rate** pickers are disabled.

> [!WARNING]
> In Virtual Mode nothing is sent to real devices. Leave it off while the store is operating.

## Scan Range {#스캔-범위}

This is the ID range that **Scan Devices** on **Overview** uses by default. Enter it in the two
fields, **Start ID** and **End ID**. Values are clamped to 1–254, and if the start is greater
than the end the two are swapped automatically. The values are saved when the field loses focus.

> [!NOTE]
> The limit here is **254**, but the **Scan Devices** dialog and the saved list accept up to
> **255**. A device with ID 255 is out of reach of this field, so find it once by typing 255
> into **End ID** in the scan dialog. → [Overview dashboard](manual:dashboard#장치-검색)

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
