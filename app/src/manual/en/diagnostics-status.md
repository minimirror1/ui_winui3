---
id: diagnostics-status
title: Connection status and the server connection test
section: troubleshoot
order: 10
summary: See the serial, server and time-sync state on one screen, check the server connection step by step, and review the operation history.
keywords: [diagnostics, connection status, server connection test#서버-연결-테스트, test connection#서버-연결-테스트, diagnostic log#진단-로그, time synchronization#시간-동기화, time sync#시간-동기화, sync now#시간-동기화, correction#시간-동기화, internet time#시간-동기화, offline#서버, online#서버, pass, fail, warning, operation history#조작-이력, operation ID#조작-이력, errors only#조작-이력, open data folder#통신-기록-찾기, acc.log#통신-기록-찾기]
screens: [diagnostics/status]
---

# Connection status and the server connection test

**Diagnostics › Connection status** gathers "what works and what does not right now" onto one
screen. Start here when something goes wrong. From the top it is laid out as **Serial** ·
**Server** · **Time sync status**. To look up past operations, see
[Operation history](#조작-이력).

## Serial {#시리얼}

The connection between the PC and the devices.

- When connected it reads **Connected — COM3 · 115200**; when not, **Disconnected**.
- Over a [direct cable](manual:serial-connection#유선-직결), **Connected** is replaced by
  **Cable open · checking board**, **Cable open · board responding** or
  **Cable open · board not responding**.
- The **Rx** · **Tx** dots blink while data flows. If both are quiet, nothing is being exchanged.
- The **Open connection panel** button raises the connect/disconnect panel directly.
  → [Serial connection settings](manual:serial-connection#연결-패널)

## Server {#서버}

Communication with the store server. The table shows the following.

| Item | Meaning |
|------|---------|
| **Server URL** | The server address in use right now |
| **Connection** | **Online** or **Offline** |
| **Last success** | When it last succeeded |
| **Last failure** | When it last failed |
| **Latest error** | The most recent error, in plain words |

Hover over **Latest error** to see exactly what the server sent back.

Below the table there is one more line reading **Online** or **Offline** (the same thing as the
**Connection** row). Under that, the **Tx** · **Rx** dots blink the moment anything is exchanged
with the server. The **Serial** card above orders them **Rx** · **Tx** and this card orders them
**Tx** · **Rx**, so read the labels rather than the positions.

## Server connection test {#서버-연결-테스트}

*Checks the server connection step by step using the server connection info currently entered.
Only read-only requests are sent.*

1. Press **Test connection**. While it runs it turns into **Testing…**.
2. Ten steps fill in one after another.
3. Press **Cancel** to stop it.
4. When it finishes, the overall result appears at the bottom.

> [!NOTE]
> The test only sends **read requests** to the server. It changes no settings and uploads no
> data, so it is safe to run while the store is operating. The overall time limit is 15 seconds.

If there is no API key, the notice **No API key is set, so the authentication step is skipped.
Only reachability is checked.** appears first.

### The ten steps {#테스트-단계}

| Step | What it checks |
|------|----------------|
| **URL check** | Whether the **Server address (Base URL)** is in a valid format |
| **DNS lookup** | Whether the host name in the address resolves to an IP |
| **TCP connect** | Whether a connection opens to that IP and port |
| **TLS handshake** | Whether the encrypted connection is established |
| **HTTP response** | Whether the server answers over HTTP |
| **Latency** | How long the response takes (**Warning** above 1 second) |
| **API key authentication** | Whether `X-API-Key` is accepted |
| **Store lookup** | Whether the configured **Store ID** · **PC ID** · mapping really exist on the server |
| **Clock skew** | The difference between the PC clock and the server time |
| **Sync status** | Whether server sync is on and there is data to upload |

### Reading the result {#테스트-결과}

Each row carries a status on the left.

- **Pass** — nothing wrong.
- **Warning** — it works, but needs checking.
- **Fail** — this is where it stopped.
- **Skipped** — an earlier step failed, so this could not be checked.
- **Pending** — its turn has not come yet.

**Fail** and **Warning** rows come with a **Cause** and a **What to do**. The "what to do" text
is written so you can simply follow it. On the right is how long that step took, in milliseconds.
For the full causes and checks, press that row's **View troubleshooting** to open its item in [Troubleshooting](manual:troubleshooting).

The overall result at the bottom is one of four.

- **Server connection OK (N ms)**
- **Connected with warnings (N ms)**
- **Server connection failed (N ms)**
- **Test cancelled**

Below it, lines such as **Target: {url}** and **X-API-Key: set (masked) · Bearer: not set**
record what the test ran with. The key value itself is never shown.

> [!TIP]
> You only need to look at the first step that came back **Fail**. Most of what follows will be
> **Skipped**. Common failures are collected in the
> [Troubleshooting FAQ](manual:faq#서버-연결-실패).

### Diagnostic log {#진단-로그}

Two buttons appear once the test finishes.

- **Copy diagnostic log** — puts the result, cause and advice for every step on the clipboard as
  text. A **Diagnostic log copied** notification confirms it.
- **Save diagnostic log** — saves the same content as a `.txt` file.

> [!TIP]
> When you ask the server administrator for help, paste what **Copy diagnostic log** gave you
> instead of writing a description. It contains the address, the time each step took and the
> reason for every failure.

## Time sync status {#시간-동기화}

*Source and status of the time sent to devices*

- **Internet time server (…)** — the time is aligned to internet standard time.
  **Last sync** and **Correction** are shown below it.
- **PC clock (not synchronized)** — the PC clock is being used as is. Below it you get
  **Not synchronized yet** or **Couldn't reach the time server — using the PC clock**.
  Hover over the latter to see the original error.

The line below that is the time being sent to the devices right now, and it updates every second. This
time and the **Last sync** time are shown in the time zone chosen under
[Country & time zone](manual:app-settings#국가시간대) in **Setup › App**, with **DST active** added
during daylight saving time. If the time differs from the store's local time, first check that this
time zone matches the store ([Store-based default](manual:app-settings#매장-기준)).
**Sync now** re-aligns it immediately.

> [!NOTE]
> The program never changes the PC clock. It only remembers the difference from internet time and
> applies it when sending to devices.

> [!SINCE 1.1.16]
> Internet time synchronization has been available since 1.1.16. It re-aligns at startup and once an hour.

## Operation history {#조작-이력}

*Who did what, and how it ended*

The **Diagnostics › Operation history** tab shows up to 500 operations from this PC, phones, the server,
scheduled runs and the app itself, newest first. The list is read again when you open the tab or change
**Source**, **Device number** or **Errors only**. Press **Refresh** to see records made after that.

| Column | Meaning |
|--------|---------|
| **Time** | Date and time the operation was recorded (PC time) |
| **Source** | Where it came from: **This PC** · **Phone web** · **Server (remote)** · **Scheduler** · **App (automatic)**. Phone web also shows the role (**Admin** · **Staff**) and a label for the connected device. |
| **Action** | What was done. Details in the form `name=value` may appear underneath in small text. |
| **Devices** | The device numbers it acted on (`#01`), or **—** when there is none |
| **Result** | **OK**, **Failed** or **Cancelled**. A failure also shows its error code underneath. |
| **Operation ID** | The value that identifies one operation |

The copy button beside an **Operation ID** puts that ID on the clipboard. The button briefly shows a check
mark, and a screen reader says **Operation ID copied.**

Use the filters at the top to find an operation.

- **Source** — **All**, or the operations of one source only.
- **Device number** — only operations that include that device. Digits only.
- **Errors only** — only operations whose result is **Failed**.
- **Search** — the box reads **Action, source, operation ID**. It searches within the list shown now.

**Source**, **Device number** and **Errors only** pick from all the records kept and show the latest 500.
**Search** only narrows the list already shown, so for an older record, narrow with the other filters first.
When nothing matches, **No matching operations** appears with a **Clear filters** button.

### Finding the communication records {#통신-기록-찾기}

Use the **Operation ID** to find what was exchanged with the devices or the server during an operation.

1. Copy the **Operation ID** of the operation.
2. Press **Open data folder**.
3. In the `logs` folder inside it, open the `acc.<date>.log` file and search for the operation ID.

Only the latest 14 communication log files are kept.

> [!TIP]
> The date in the file name and the times inside the file are in UTC. Depending on your time zone, an
> operation may be in the file dated the day before or after.
