---
id: server-setup
title: Store and server connection settings
section: setup
order: 20
summary: Sets up the server connection from end to end — the API key, registering the store, PC and objects, the mapping, and saving.
since: 1.1.7
keywords: [store, server, API key#api-키, X-API-Key#api-키, authentication#api-키, Base URL#서버-접속-정보, Bearer token#서버-접속-정보, server selection#서버-선택, registration wizard#등록-마법사, object#오브제-매핑, mapping#오브제-매핑, sync#서버-접속-정보, Store ID#로컬-pc-설정, PC ID#로컬-pc-설정]
screens: [setup/server]
---

# Store and server connection settings

**Setup › Store & server** is the screen that attaches this PC to the store server.
*Compare and sync the server catalog with this PC's local backend settings.*

The screen is split into two columns. **Server selection** (plus **Open registration wizard**)
and **Connection info** are on the left; **Local PC settings** and **Object mapping** are on
the right.

When installing, work through it in this order.

1. Enter the [API key](#api-키).
2. Pick country → store → PC under [Server selection](#서버-선택).
3. If they are not on the server yet, create the store, the PC and the objects with the
   [registration wizard](#등록-마법사).
4. Match the server objects to device IDs under [Object mapping](#오브제-매핑).
5. Press **Save** at the top right. The result message appears to the left of the **Save**
   button — for example **저장했습니다.** ("Saved.").
6. Confirm with **Test connection** on
   [Diagnostics › Connection status](manual:diagnostics-status#서버-연결-테스트).

> [!WARNING]
> Values on this screen are only written to this PC when you press **Save**. Do not leave the
> screen without pressing it. There are two exceptions: the **API key** is saved separately the
> moment you press the **Set** button beside its field, and **Save** in the **Edit object
> mapping** dialog also writes straight away. Neither needs the screen's **Save** afterwards.

> [!NOTE]
> The status messages this screen shows next to **Save** (saving, applying server values,
> comparing, the store list being empty) are hard-coded in Korean and stay Korean even with the
> app set to English. Only the field labels and buttons are translated.

## API key {#api-키}

Every request sent to the server carries the API key (`X-API-Key`).
The key is kept in the Windows credential store, and a key you have saved is never shown again.

> [!SINCE 1.1.15]
> API key authentication and the prompt at startup exist from 1.1.15.

### The dialog asked at startup {#api-키-시작-창}

If no key is stored, the **Backend API key** dialog appears when you start the program.
*An API key is required to communicate with the backend.*

1. Paste the key into the **Enter the server API key** field.
2. Press **Save**.
3. Once saved, the dialog closes and a server connection test runs once right away, with the
   result as a notification. For example: **Server connection OK (412 ms)**

- If saving fails, the dialog stays open and the cause is shown in red.
- **Start without API key** starts the program with no key. Server features do not run, and the
  dialog will not appear again the next time you start.
- Closing it with `Esc` or a click outside also starts without a key, but the dialog comes back
  the next time you run the program.

> [!WARNING]
> If you chose **Start without API key** and set a key afterwards, the server features only
> start running after the program is restarted.

### Entering or changing the key later {#api-키-변경}

1. On the **Connection info** card, press **Edit connection info**.
2. Enter the key in the field inside the **X-API-Key** box that unfolds below.
3. Press **Set** next to it.
4. Check that the note in the same box changes to **An API key is set.**
   While there is none it reads **No API key is set.**
   That note is only visible while **Edit connection info** has the card unfolded.

## Server selection {#서버-선택}

You narrow things down in order: country code → store → PC. Picking one step fills the next list
from the server.

1. Type or pick a **Country Code**. Only codes on the ISO 3166-1 list are accepted; anything else
   shows an error and no stores are looked up.
2. Pick a **Store**. It is disabled until a country is picked.
3. Pick a **PC**. It is disabled until a store is picked.
4. Press **Apply server values**. The values of the store and PC you picked fill
   **Local PC settings** and **Store & PC identifiers** below.

- **Loading…** is shown while a list is being fetched.
- If the chosen country has no stores, **해당 국가에 등록된 스토어가 없습니다.** ("No stores are
  registered for this country.") appears.
- If a list could not be fetched, the reason appears in its place.
- **Apply server values** can only be pressed once the PC is picked and all its details are loaded.

The **Server objects** list below shows the objects registered to the chosen store and PC,
read-only. When there are none it reads **No objects yet.**

## Registration wizard {#등록-마법사}

Use this when putting a new store or a new PC on the server for the first time.
Press **Open registration wizard**, right below **Apply server values** on the
**Server selection** card. It is disabled until a country code is picked, with the hint
**Select a country code first to enable registration.**

There are three steps, and in each one you choose either **Select existing** or **Create new**.
The **Edit** button on the **Select existing** side is disabled until you pick an item from the
list first.

> [!WARNING]
> **If a step fails partway through, any Store/PC/Object already created will not be rolled back
> automatically.** Even if step 2 fails, the store created in step 1 stays on the server. When
> you try again, pick that store with **Select existing**.

### Step 1/3 — Store {#등록-단계-1}

- **Select existing** — pick a store from the list. **Edit** reads the current values from the
  server so you can change **Store Name** · **Country Code** · **Address** · **Latitude** ·
  **Longitude** · **Timezone**. Anything you changed is pushed to the server when you press **Next**.
- **Create new** — **Next** is only enabled once **Store Name** · **Country Code** · **Address** ·
  **Latitude** · **Longitude** · **Timezone** are all filled in. The country code must be on the
  ISO 3166-1 list, and latitude and longitude must be numbers. The **Operating hours** table below also takes the **Open** and **Close** time for
  each day.

### Step 2/3 — PC {#등록-단계-2}

- **Select existing** — pick from the PC list of the store you chose in step 1. **Edit** lets you
  change **PC Name** · **Software Version**.
- **Create new** — **Next** is only enabled once both **PC Name** and **Software Version** are
  filled in.

### Step 3/3 — Object {#등록-단계-3}

- **Select existing** — pick from the **Object** list. **Edit** lets you change **Object Name** ·
  **Start Time** · **End Time** · **Operation Status** · **Board ID** · **Board Type** ·
  **Firmware Version**.
- **Create new** — **Finish** is only enabled once **Object Name** · **Start Time** ·
  **End Time** · **Board ID** · **Board Type** · **Firmware Version** are all filled in.

Pressing **Finish** applies the result to **Server selection** and the identifier fields below,
and closes the dialog. **Back** appears from step 2 and returns to the previous step. **Cancel**
closes the dialog at any point. If a step fails, the reason stays in red at the bottom of the
dialog and it does not advance.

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
- **X-API-Key** — see [above](#api-키-변경).

The **Run the server connection test under Diagnostics › Connection status** link under the card
takes you to the test screen.

## Local PC settings {#로컬-pc-설정}

These are the values this PC uses to announce itself to the server.

- **Sync Interval Seconds** — the gap between exchanges with the server. Must be 1 or more.
- **PC Name**
- **Software Version**

Below it, **Store & PC identifiers** holds **Store ID** · **Store Name** ·
**Store Country Code** · **PC ID**. **Apply server values** or the registration wizard usually
fills these in, so you rarely need to edit them yourself.

**Compare with server**, at the right of the card heading, checks these values against the server
values and shows a summary plus per-item results in the **Comparison result** box at the bottom
of the card. Items that do not match are in red. For three of them — **Software Version** ·
**Store Country Code** · **PC ID** — the reason also appears directly under the input field.

## Object mapping {#오브제-매핑}

A table that links a server object to the device ID this PC uses, one to one.
The columns are **Object name** · **Server object ID** · **Local ID**.
**Local ID** shows **—** on rows that are not linked yet.

1. Press **Edit mapping**. The **Edit object mapping** dialog opens.
2. For each object, type the **device ID** (a number) that belongs to it in the field beside it.
3. Press **Save**.

- If it is not a number you get **The local object ID must be a number.**
- If you use the same number twice you get **Duplicate local object IDs are not allowed.**
- Mappings that are not in the server list are gathered separately in the
  **Not in current server list** area at the bottom of the dialog. That means the object was
  deleted on the server or you picked a different store — clear the field if you do not need it.
- Closing with **Cancel** discards your edits.
- If there are no server objects at all, the dialog only shows **No objects yet.**

> [!TIP]
> With an empty mapping there is no data to upload to the server. The **Sync status** step of the
> connection test reports it as **No device-object mappings, so nothing would be uploaded**.
