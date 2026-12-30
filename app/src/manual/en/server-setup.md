---
id: server-setup
title: Store and server connection settings
section: setup
order: 20
summary: The connection wizard walks you through server → API key → store → this PC → link devices → review → register, and can create a new store.
since: 1.1.7
keywords: [store, server, API key#api-키, X-API-Key#api-키, authentication#api-키, Base URL#서버-접속-정보, Bearer token#서버-접속-정보, server selection#서버-선택, registration wizard#등록-마법사, connection wizard#등록-마법사, setup wizard#등록-마법사, do it later#이어서-하기, continue#이어서-하기, resume#이어서-하기, registration status#등록-상태-카드, edit registration#등록-상태-카드, open connection diagnostics#등록-상태-카드, new store#새-매장, add a store#새-매장, create store#새-매장, country#새-매장, region#새-매장, address#새-매장, latitude#새-매장, longitude#새-매장, time zone#새-매장, duplicate name#새-매장, default hours#새-매장, PC matching#pc-매칭, which PC is this#pc-매칭, register as a new PC#pc-매칭, rename PC#pc-매칭, reinstall#pc-매칭, replaced PC#pc-매칭, create new#새-오브제, new object#새-오브제, object name#새-오브제, register only#등록-마무리, register on the server only#등록-마무리, connect now#등록-마무리, connect right away#등록-마무리, object#오브제-매핑, mapping#오브제-매핑, fix device links#오브제-매핑, sync#서버-접속-정보, Store ID#로컬-pc-설정, PC ID#로컬-pc-설정]
screens: [setup/server]
---

# Store and server connection settings

**Setup › Store & server** is the screen that attaches this PC to the store server.
*Compare and sync the server catalog with this PC's local backend settings.*

The [registration status card](#등록-상태-카드) sits at the top left and the
[Object mapping](#오브제-매핑) card at the top right. The former screen (server selection, connection info,
local PC settings and their **Save**) is collapsed under **Advanced settings (for support)** — normally
you never need to open it.

After setup you can re-check any time with **Test connection** in
[Diagnostics › Connection status](manual:diagnostics-status#서버-연결-테스트).

> [!WARNING]
> Values inside **Advanced settings** are written only when you press the **Save** inside it.
> The wizard and the status card save on their own, so there is nothing extra to press.

## Registration status card {#등록-상태-카드}

Shows at a glance whether this PC is connected to the store server, with buttons for what to do next.

- **Not connected yet** — **Not connected to the store server yet** and a **Connect to the store
  server** button, which opens the [connection wizard](#등록-마법사). If a registration was left
  unfinished, a line **On {date} you got as far as {step}.** appears with **Continue** · **Start over**
  instead.
- **Connected** — the title is **Connected to the store server** (with sync off,
  **Registered · sync off**) and the card lists:

| Item | Content |
|------|---------|
| **Server** | Server address, followed by **(default)** for the default server |
| **Store** | Store name · country |
| **This PC** | The name this PC is registered under |
| **Linked devices** | Devices linked to server objects; if objects have vanished from the server, **⚠ N not found on the server** |
| **Server sync** | On/off switch; saved as soon as you flip it |
| **Last sync** | Last success (e.g. **3 min ago**); after a later failure, **⚠ Failed … — Open connection diagnostics** |
| **API key** | **Saved**, or **⚠ Missing — Add key** → [API key](#api-키) |

Buttons under the card:

- **Edit registration** — opens the wizard filled in with the saved store and PC (starting at the
  **Server** step, without the intro screen). With an unfinished registration, **Continue** shows here
  instead.
- **Open connection diagnostics** — goes to [Diagnostics › Connection status](manual:diagnostics-status).

To fix only the device links, use **Fix device links** on the [Object mapping](#오브제-매핑) card.

## API key {#api-키}

Every request to the server carries the API key (`X-API-Key`). The key is kept in the Windows
credential store and is never shown on screen again once saved.

> [!SINCE 1.1.15]
> API-key authentication and the startup prompt have been available since 1.1.15.

### The startup prompt {#api-키-시작-창}

With no key stored, the **Backend API key** dialog opens at launch.
*An API key is required to talk to the backend. You can also connect step by step in Setup › Store & server.*

1. Paste the key into the **Enter the server API key** box.
2. Press **Save**.
3. Once saved the dialog closes and a server connection test runs once, its result shown as a
   notification — e.g. **Server connection OK (412 ms)**.

- If saving fails the dialog stays open with the reason in red.
- **Start without API key** starts without one: server features stay off, and this dialog is
  not shown again at the next launch.
- Closing with `Esc` or a click outside also starts without a key, but the dialog returns next time.

### Entering or changing the key later {#api-키-변경}

Use **Add key** on the status card's **API key** row (when no key is saved), or the wizard's
**API key** step. The **Open the wizard's API key step** link under **Advanced settings ›
Edit connection info** opens the same screen.

1. Paste the key and press **Check key and continue** (or **Check key and save** when only the key changes).
2. The key is saved **only after the server accepts it** — a mistyped key never replaces a working one.
3. **✓ Key confirmed.** means you are done. Server features start right away, so no restart is
   needed even if you once chose **Start without API key**.

## Server selection {#서버-선택}

A support tool inside **Advanced settings**: narrow down country code → store → PC, then
**Apply server values** fills the **Local PC settings** fields. For normal registration and
changes, use the [connection wizard](#등록-마법사).

- **Loading…** shows while a list loads.
- A country with no stores shows **No stores are registered for this country.**
- **Apply server values** works only once a PC is picked and its details are loaded.

## Connection wizard {#등록-마법사}

Walks you through attaching this PC to the store server, one question per card; about 3–5 minutes.
One line at the top of the card shows the current step (e.g. **Step 3 of 6 · Store**), the step
names (**Server → API key → Store → This PC → Link devices → Review**) and, at the right end,
**Do it later**; the line's bottom edge is the progress bar. Finished steps get a ✓. In a narrow window
the step names don't wrap: the line shifts sideways so the current step stays in view.
The first time, a **Before you start** screen (what you need and the order) comes first; **Start**
moves on.

The card fits the window height. The step line and the title at the top and the button row at the
bottom (**Back**, **Next** and so on) always stay in view; when a step is long, only the content between
them scrolls. While the wizard is open, the **Setup** title and tabs above it share one line and line up
with the wizard card's column.

```guide
id: server-wizard-start
```

1. **Server** — the default server is right for most stores and is checked as soon as you arrive
   (**✓ Connected to the server**). For another address open **Use a different server address (advanced)**.
2. **API key** — as [above](#api-키-변경). With a key already stored, **Keep the saved key** is the
   default; **Replace with a new key** changes it only after the new key checks out.
3. **Store** — pick the **Country** (usually pre-filled) to list its stores. Narrow the list with
   **Search stores**, pick one and press **Continue with this store**. Each store shows
   **N PC(s) registered**, and the one this program uses now is marked **Current store**. Missing?
   Go to **Create a new store** → [Creating a new store](#새-매장)
4. **This PC** — pick which of the store's PCs this is, or register a new PC → [Picking the PC](#pc-매칭)
5. **Link devices** — pick a server object for each device you found. Each device is shown as
   "… (ID …)", and its name follows [the same rule as the Overview cards](manual:dashboard#카드-읽기).
   Same names are paired up front, and a new PC defaults to **Create new…**. Picking **Create new…**
   adds a box for the new object's name under that row → [New object name](#새-오브제)
   No devices? **Link later and continue**.
6. **Review** — check the summary and press **Register**. Each line's **Change** takes you to that step.
   The **Turn on server sync** switch is here too. For a new store you also choose
   [what happens afterwards](#등록-마무리).

```guide
id: server-wizard-store
```

**Nothing is created on the server until step 6's Register.** A progress list (create store →
register PC or rename PC → create objects → save on this PC → check connection) ticks off one by one;
if one fails you get the cause, how to fix it, and **Try again** — items already created are not
created again. When it is done, the **Connection complete** screen offers **Go to Overview**, **Set operating
hours** and **Fix device links**.

Once registration connects this program to a store, that store's region (country and time zone)
is applied once as the default under **Setup › App** › **Country & time zone**. If the store's time
zone does not identify a region, it is not applied, and a notice under **Setup › App**
(**The store's time zone needs checking**) asks you to pick the region
→ [Store-based default](manual:app-settings#매장-기준)

Errors show **one-line cause + how to fix + action button** (e.g. **The API key doesn't match** →
**Enter the key again**) instead of the raw server text, which stays under **Details**; **Copy
details for support** copies what support needs.

When an error block appears, the content scrolls so the block is in view. If the error is about an
input (**Server address**, **API key**, the store list, a new store's **Store name**), that input is kept
in view as well; when both don't fit, the block's buttons come first. If you had pressed a button and were
waiting for the result, keyboard focus moves to the block's first button (e.g. **Enter the key again**,
**Try again**); if you were typing in an input, focus stays there.

If the server accepts the connection but then goes silent, the request is cut off after about
30 seconds and **The server is taking too long** appears. Check the server and network, then try again.

### Do it later and Continue {#이어서-하기}

**Do it later** at the top right of the card (or `Esc`) closes the wizard at any point. Your answers
stay on this PC — only the API key is never kept. When you open it again, **Continue where you left
off?** asks first: **Continue** or **Start over**. **Continue** on the status card goes to the same
place. Items already created on the server are not created again.

### Creating a new store {#새-매장}

**Create a new store** on the store step (or **Can't find it? Create a new store** under the list)
opens **Enter the new store's details**. **Nothing is created yet: the store is added to the server
only when you press Register on the last step.**

- **Country** — type a code (`SG`) or a country name in Korean, English or a common alias to get
  suggestions (e.g. **singa** → **Singapore / 싱가포르 / SG**). After you pick one, its name shows under the field. A value not in the list shows
  **Please pick a country from the list.**
- **Store name** (required) — the name on the sign is enough. When the store is created, leading and
  trailing spaces are removed and runs of spaces inside the name become one. Names of stores already
  on the server are not changed.
- **Address** (required)
- **More details (optional)** — opens **Time zone** and **Latitude** · **Longitude** (numbers, e.g.
  `37.5245`). Leave latitude and longitude blank to fix them later on the server.
  - **Time zone** is picked from the same search list as in **Setup › App**
    ([How to search](manual:app-settings#지역-검색)), with the chosen country's zones listed first.
  - It starts out as this PC's time zone (such as **South Korea (UTC+9)**), with
    *Pre-filled with this PC's time zone.* below.
  - If this PC's time zone is not in the list, the time zone set under **Setup › App** is filled in
    (`Asia/Seoul` if that cannot be used either), with
    *This PC's time zone is not in the list, so another one is filled in. Check the store's time zone.*
  - Changing the country does not change the time zone, so check that it is the store's.

If a field is missing or wrong when you press **Continue with the new store**, a
**Fields to check: N** box appears at the top of the form; click a field name to jump to it.

If a store with the same name already exists in that country, **A store with this name already
exists.** and **Show it in the list** appear under the name. Continuing anyway asks once more
(**A store with this name already exists**): **Use a different name** or **Create anyway**.

```guide
id: server-wizard-new-store
```

A new store is registered with hours **09:00–18:00 every day**. Set the real hours afterwards in
[Operating hours](manual:operating-hours#서버-마스터-스케줄).

### Picking the PC {#pc-매칭}

For an existing store, **Which PC is this?** lists every PC registered in that store, with
**Register as a new PC** at the bottom. Each PC shows **N device(s)**.

- The PC this program uses now has the **Already registered from this computer** badge and is
  selected from the start.
- A PC whose name equals this computer's name is marked **Same as this computer's name**.
- If this PC was reinstalled or replaced, pick its earlier entry. **Picking alone changes nothing on
  the server.**
- If you change the **PC name** after picking an existing PC, the server's name is changed when you
  register (**Rename PC** in the progress list).
- **Register as a new PC** pre-fills the name from the computer name (or `{store} PC {n}`); keep it or
  change it. If the store already has a PC with that name, you are told to pick it in the list above.
  The PC is created when you press Register. The store name in `{store} PC {n}` has its extra spaces
  tidied up.

```guide
id: server-wizard-pc-match
```

For a new store there is no PC list — just the name.

### New object name {#새-오브제}

When you pick **Create new…** as a device's object on the **Link devices** step, a
"New object name for …" box appears under that row (for example **New object name for Device 3**).

- It starts out with the device's name from the [saved list](manual:dashboard#저장-목록), or
  "Device …" (for example **Device 3**) if there is none. Keep it or change it. Leading and trailing
  spaces are dropped.
- In these cases the reason appears under the box and **Next** cannot be pressed.
  - The box is empty — "Enter an object name."
  - The chosen PC already has an object with this name — "This PC already has an object with this
    name." Pick that object from the list to link to it, or enter a different name.
  - Another device's new object name is the same — "Another device already uses this new object
    name." (shown on the row of the device with the higher ID)
- Names are compared ignoring case, spaces, `_` and `-`. `Lobby Dino` and `lobby-dino`, for
  example, count as the same name.
- On the **Review** step, the names to be created appear under the **Device links** line as
  "New objects: …". If a name still has a problem, "Fix the new object names before registering."
  appears and **Register** is off. Use **Change** on the **Device links** line to go back and fix it.
- An empty name is never sent to the server. If an object were about to be created with an empty
  name, the program stops before sending the request and shows "The object name is empty. Enter a
  name and try again."
- If the server does not accept a new object, the **Create objects** step shows "The server did not
  accept the new object." Check the name on the **Link devices** step and try again. Objects that
  were already created are not created again.

> [!NOTE]
> In the **Save on this PC** step of the registration, every device linked to an existing object
> and every device a new object was created for gets that object's name as its name in the saved
> device list. A name that already follows the
> [objet name_number_tag](manual:dashboard#저장-목록) format (for example `곰_01_A`) is not changed.
> Devices not yet on the list are added, and notes are kept. If the saved list cannot be written,
> the registration still carries on. The **Overview** cards and device detail show the name in the
> saved list.

### After registering a new store {#등록-마무리}

When you create a new store, **What should happen after registering?** appears at the bottom of the
**Review** step.

| Choice | Server | This program |
|--------|--------|--------------|
| **Only register on the server and finish** (default) | Creates the store and the PC | Store/PC settings, device links and country/time zone stay **as they are**; no objects are created |
| **Connect this program to the new store and PC right away** | Creates the store, PC and any objects needed | **Switches** to the new store and PC; device links and the time-zone default are applied |

```guide
id: server-wizard-finish-choice
```

- With **register only**, the **Device links** line reads **Device links are not applied this time** and
  the **Turn on server sync** switch disappears. It ends on **Registered on the server**. To connect
  this PC to that store later, open the wizard again (**Edit registration**) and pick the store.
- Use **register only** when this program's connection must not change — for example when you use a PC
  at another store to create the new store on its behalf. If this PC really sits in the new store, choose
  **connect right away**.

## Connection info {#서버-접속-정보}

This is normally locked (**Connection info is locked.**).
To change it, press **Edit connection info**, and lock it again with **Lock connection info**
when you are done.

- **Server sync** — turn it off and nothing is exchanged with the server periodically. This
  switch sits outside the lock, so you can flip it without pressing **Edit connection info**.

The three items below are only visible once **Edit connection info** has unlocked the card.

- **Server address (Base URL)** — enter the full address starting with `https://`. Paths such as `/v1/service` are
  appended by the program, so do not type them.
- **Bearer token** — only fill this in when the server requires it.
- **API key (X-API-Key)** — the key is not entered here. Press **Open the wizard's API key step** ([above](#api-키-변경)).

The **Run the server connection test under Diagnostics › Connection status** link under the card
takes you to the test screen.

## Local PC settings {#로컬-pc-설정}

These are the values this PC uses to announce itself to the server.

- **Sync interval (seconds)** — the gap between exchanges with the server. Must be 1 or more.
- **PC name**
- **Software version**

Below it, **Store & PC identifiers** holds **Store ID** · **Store name** ·
**Store country code** · **PC ID**. The connection wizard usually fills these in, so you rarely
need to edit them yourself.
Leading and trailing spaces in **Store name** are removed when saved.
*Changing these by hand can break the server connection. Normally use “Edit registration” above.*

**Compare with server**, at the right of the card heading, checks these values against the server
values and shows a summary plus per-item results in the **Comparison result** box at the bottom
of the card. Items that do not match are in red. A **Store name** that differs only in leading or
trailing spaces counts as matching. For three of them — **Software version** ·
**Store country code** · **PC ID** — the reason also appears directly under the input field.

## Object mapping {#오브제-매핑}

A table that links a server object to the device ID this PC uses, one to one.
The columns are **Server object** (the object name, with its ID in small text below) · **Device ID**.
**Device ID** shows **—** on rows that are not linked yet; mappings not in the server list
are marked **Not in current server list**.

To change them press **Fix device links** at the right of the card header (shown only once registered). The wizard's device-link screen opens: pick a server object
for each device and **Save** — it is written straight away, and the saved device list takes the
linked object names as the device names. Picking one object for two devices
unlinks the first one, with a notice. This screen never creates objects on the server (use
**Edit registration** for that).

> [!TIP]
> With an empty mapping there is no data to upload to the server. The **Sync status** step of the
> connection test reports it as **No device-object mappings, so nothing would be uploaded**.
