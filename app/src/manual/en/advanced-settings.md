---
id: advanced-settings
title: Advanced items
section: troubleshoot
order: 10
parent: diagnostics-status
summary: The collapsed development and support items at the bottom of the Diagnostics screen. You normally don't need to open them.
keywords: [advanced, settings file#설정-파일, response timeout#응답-타임아웃, periodic PING#주기-ping, PING interval#주기-ping, PINGs missed before disconnect#주기-ping, payload preview#페이로드-미리보기, demo traffic#가상-트래픽, add demo traffic#데모-트래픽]
---

# Advanced items

At the very bottom of the **Diagnostics** screen there is a collapsed area called **Advanced**.
It holds the same content on all three tabs (**Connection status** · **Serial monitor** ·
**Server traffic**).

> **For development and support. You normally don't need to open this.**

> [!WARNING]
> The values in here change how the program talks to the devices. Do not change them without
> guidance from support.

Switching tabs collapses it again.

## Settings file {#설정-파일}

- **Open settings folder** — opens the folder the settings are stored in, in Windows Explorer.
- **Open settings file** — opens the settings file itself.

> [!TIP]
> This is the first file support will ask for when the settings are get mixed up.

## Demo traffic {#가상-트래픽}

The **Demo traffic on** / **Demo traffic off** switch.
Turn it on and fake traffic flows through the serial monitor even with no real device, so you can
check how the screen behaves.

## Response timeout {#응답-타임아웃}

*Time to wait for the next packet after one is received (seconds)*

Enter a value between 0.1 and 60 seconds. It is saved when the field loses focus.
Support may ask you to raise it when poor wireless conditions often leave devices with no response.

## Periodic PING {#주기-ping}

- **Periodic PING** — *When enabled, PING packets are sent periodically*
- **PING interval** — *PING interval in seconds (1–60)*
- **PINGs missed before disconnect** — *A device shows as disconnected after this many PINGs in a row go unanswered (1–20)*

The PING also carries the time information sent to the device.

**PINGs missed before disconnect** defaults to 3. While fewer PINGs than this go unanswered in a row, the
device is not switched to disconnected and keeps its previous status; one answer starts the count over. It
keeps a device from turning into **No response** every time a radio packet or two is lost. With 1, a single
missed PING shows at once. The value is saved when the field loses focus, and a value outside 1–20 is set
to 1 or 20.

> [!NOTE]
> While the USB receiver link is down and PINGs cannot be sent, devices show **No response** at once regardless
> of this number, and those cycles are not counted in the [PING statistics](manual:device-inspect#ping-통계).

> [!SINCE 1.1.20]
> **PINGs missed before disconnect** can be set from 1.1.20.

> [!WARNING]
> With **Periodic PING** off, device status is not refreshed and the time is not delivered either.
> Leave it on unless you have a specific reason not to.

## Payload preview {#페이로드-미리보기}

Shows the PING content built from the current **Country code** and **Time zone** on
**Setup › App**, both as text a person can read and as a `payload:` hex string.
It is read once when you open **Advanced**, so collapse and re-expand it after changing the
country or the time zone.

## Add demo traffic {#데모-트래픽}

The **Add demo traffic** button inserts one example row into the
**Diagnostics › Server traffic** list. Use it only to check that the screen renders properly.
It does not actually send a request to the server.
