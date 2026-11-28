---
id: server-setup
title: Store and server connection settings
section: setup
order: 20
summary: The connection wizard walks you through the server check, API key, store and PC, device links and registration.
since: 1.1.7
keywords: [store, server, API key#api-키, X-API-Key#api-키, authentication#api-키, Base URL#서버-접속-정보, Bearer token#서버-접속-정보, server selection#서버-선택, registration wizard#등록-마법사, connection wizard#등록-마법사, registration status, object#오브제-매핑, mapping#오브제-매핑, sync#서버-접속-정보, Store ID#로컬-pc-설정, PC ID#로컬-pc-설정]
screens: [setup/server]
---

# Store and server connection settings

**Setup › Store & server** is the screen that attaches this PC to the store server.
*Compare and sync the server catalog with this PC's local backend settings.*

The **registration status card** at the top is where everything starts. The **Object mapping**
list sits beside it, and the former screen (server selection, connection info, local PC settings
and their **Save**) is folded under **Advanced settings (for support)** — normally you never
need to open it.

- Not connected yet: the card says **Not connected to the store server yet** and offers
  **Connect to the store server**, which opens the [connection wizard](#등록-마법사).
- Connected: the card lists server, store, this PC, linked devices, server sync, last sync and
  the [API key](#api-키). The **Server sync** switch saves as soon as you flip it. **Edit registration** opens
  the wizard filled in with the current values; **Fix device links** opens only the devices screen.

After setup you can re-check any time with **Connection test** in
[Diagnostics › Connection status](manual:diagnostics-status#서버-연결-테스트).

> [!WARNING]
> Values inside **Advanced settings** are written only when you press the **Save** inside it.
> The wizard and the status card save on their own.

## API key {#api-키}

Every request to the server carries the API key (`X-API-Key`). The key is kept in the Windows
credential store and is never shown on screen again once saved.

> [!SINCE 1.1.15]
> API-key authentication and the startup prompt exist since 1.1.15.

### The dialog asked at startup {#api-키-시작-창}

With no key stored, the **Backend API key** dialog opens at launch.
*An API key is required to talk to the backend. You can also connect step by step in Setup › Store/Server.*

1. Paste the key into the **Enter the server API key** box.
2. Press **Save**.
3. Once saved the dialog closes and a server connection test runs once, its result shown as a
   notification — e.g. **Server connection OK (412 ms)**.

- If saving fails the dialog stays open with the reason in red.
- **Start without an API key** starts without one: server features stay off, and this dialog is
  not shown again at the next launch.
- Closing with `Esc` or a click outside also starts without a key, but the dialog returns next time.

### Entering or changing the key later {#api-키-변경}

Use **Add key** on the status card's **API key** row (when no key is saved), or the wizard's
**API key** step. The **Open the wizard's API key step** link under **Advanced settings ›
Edit connection info** opens the same screen.

1. Paste the key and press **Check key and continue** (or **Check key and save** when only the key changes).
2. The key is saved **only after the server accepts it** — a mistyped key never replaces a working one.
3. **✓ Key confirmed.** means you are done. Server features start right away, so no restart is
   needed even if you once chose **Start without an API key**.

## Server selection {#서버-선택}

A support tool inside **Advanced settings**: narrow down country code → store → PC, then
**Apply server values** fills the **Local PC settings** fields. For normal registration and
changes, use the [connection wizard](#등록-마법사).

- **Loading…** shows while a list loads.
- A country with no stores shows **해당 국가에 등록된 스토어가 없습니다.**
- **Apply server values** works only once a PC is picked and its details are loaded.

## Connection wizard {#등록-마법사}

Walks you through attaching this PC to the store server, one question per screen; about 3–5
minutes. **Do it later** (or `Esc`) keeps your answers on this PC so you can pick up again with
**Continue** on the status card. The API key is never kept.

1. **Server** — the default server is right for most stores and is checked as soon as you arrive.
   For another address open **Use a different server address (advanced)**.
2. **API key** — as [above](#api-키-변경). With a key already stored, **Keep the saved key** is the default.
3. **Store** — pick the country (usually pre-filled), search the list and press **Continue with this
   store**. Missing? **Create a new store** needs only a name and an address; coordinates and time zone
   are optional, and hours are registered as 09:00–18:00 daily — set the real ones in Operating Hours.
4. **This PC** — if this PC is already registered in that store it is found for you; otherwise keep
   or change the name pre-filled from the computer name.
5. **Devices** — pick a server object for each device you found. Same names are paired up front, and
   a new PC defaults to **Create new**. No devices? **Link later and continue**.
6. **Review** — check the summary and press **Register**. Each line's **Change** takes you to that step.

**Nothing is created on the server until step 6's Register.** A progress list (create store →
register PC → create objects → save on this PC → check connection) ticks off one by one; if one
fails you get the cause, how to fix it, and **Try again** — items already created are not created
again. When it is done, **All connected** offers **Go to the dashboard** or **Set operating hours**.

Errors show **one-line cause + how to fix + action button** (e.g. **The API key doesn't match** →
**Enter the key again**) instead of the raw server text, which stays under **Details**; **Copy
details for support** copies what support needs.

## Connection info {#서버-접속-정보}

This is normally locked (**Connection info is locked.**).
To change it, press **Edit connection info**, and lock it again with **Lock connection info**
when you are done.

- **Sync Enabled** — turn it off and nothing is exchanged with the server periodically. This
  switch sits outside the lock, so you can flip it without pressing **Edit connection info**.

The three items below are only visible once **Edit connection info** has unlocked the card.

- **Base URL** — enter the full address starting with `https://`. Paths such as `/v1/service` are
  appended by the program, so do not type them.
- **Bearer Token** — only fill this in when the server requires it.
- **X-API-Key** — not typed here any more; use **Open the wizard's API key step** ([above](#api-키-변경)).

The **Run the server connection test under Diagnostics › Connection status** link under the card
takes you to the test screen.

## Local PC settings {#로컬-pc-설정}

These are the values this PC uses to announce itself to the server.

- **Sync Interval Seconds** — the gap between exchanges with the server. Must be 1 or more.
- **PC Name**
- **Software Version**

Below it, **Store & PC identifiers** holds **Store ID** · **Store Name** ·
**Store Country Code** · **PC ID**. The connection wizard usually fills these in, so you rarely
need to edit them yourself.
*Changing these by hand can break the server connection. Normally use 'Edit registration' above.*

**Compare with server**, at the right of the card heading, checks these values against the server
values and shows a summary plus per-item results in the **Comparison result** box at the bottom
of the card. Items that do not match are in red. For three of them — **Software Version** ·
**Store Country Code** · **PC ID** — the reason also appears directly under the input field.

## Object mapping {#오브제-매핑}

A table that links a server object to the device number this PC uses, one to one.
The columns are **Object name** · **Server object** · **Device number**.
**Device number** shows **—** on rows that are not linked yet; mappings not in the server list
are marked **Not in current server list**.

To change them press **Fix device links**. The wizard's devices screen opens: pick a server object
for each device and **Save** — it is written straight away. Picking one object for two devices
unlinks the first one, with a notice. This screen never creates objects on the server (use
**Edit registration** for that).

> [!TIP]
> With an empty mapping there is no data to upload to the server. The **Sync status** step of the
> connection test reports it as **No device-object mappings, so nothing would be uploaded**.
