---
id: dashboard
title: Overview dashboard
section: operate
order: 20
summary: Read the device cards, scan for devices and manage the saved list.
keywords: [overview, dashboard, device card, scan devices#장치-검색, scan#장치-검색, edit saved list#저장-목록, objet name#저장-목록, name format#저장-목록, saved list#저장-목록, missing#누락-장치, no response#카드-읽기, missed#카드-읽기, PING success rate#카드-읽기, device name#카드-읽기, play, pause, Space#단축키, keyboard shortcuts#단축키, unlock#조작-잠금, control lock#조작-잠금, locked#조작-잠금]
screens: [dashboard]
---

# Overview dashboard

**Overview** in the left menu is the operating screen that shows the store devices as cards.
The heading is **Overview**, followed by a **?** (**Help**) button, a **Scan devices** button,
a **Save scan results to the saved list** button and an **Edit saved list** button. In a narrow
window the buttons move to the next line. At the right end of the same row is the **Unlock** button that
opens the cards' playback controls → [Playback control lock](#조작-잠금)

## Summary row {#요약-줄}

When there is at least one card, chips above the grid show how many devices are in each state.

| Chip | Meaning |
|------|---------|
| **Playing N** | Devices playing a motion |
| **Paused N** | Devices that are paused (hidden when it is 0) |
| **Stopped N** | Devices that are stopped |
| **No response N** | Devices that are not answering. Red border when it is 1 or more |
| **Errors N** | Devices reporting an error. Red border when it is 1 or more |
| **Power OFF N** | Devices whose power is OFF |

If you use a saved list and the scan does not match it, one more line appears below it.
For example: **9 of 10 saved device(s) responded · 1 new device(s) found**
When every saved device responded and nothing new was found, the line is hidden. Hover over
the line to see the detailed counts (Saved · Scanned · Matched · Missing · Extra).

While a device scan is running this line is hidden, and the chips count only the devices that
currently have a card. The comparison with the saved list happens after the scan finishes
→ [Missing devices](#누락-장치)

## Reading a card {#카드-읽기}

One card is one device. From the top: the name, the status in large text, and the 3-digit
device ID on the right.

The name is chosen in this order. The device detail header uses the same rule.

1. The name written in the [saved list](#저장-목록)
2. If the saved list has no name, the name of the server object linked to that device
   → [Object mapping](manual:server-setup#오브제-매핑)
3. If neither exists, "Device …" (for example **Device 3**)

An empty name or an automatic default such as **Device 3** is skipped even if it is in the saved list.

The status text is one of the following, and the ones higher in the list take precedence.

1. **No response** — the device is not answering. For the periodic PING, the device enters this state only
   after [PINGs missed before disconnect](manual:advanced-settings#주기-ping) (default 3) go unanswered in a row.
2. **Error** — the device reported an error state.
3. **Playing** / **Paused** / **Stopped** / **Unknown**

The vertical strip on the left of the card and the progress bar change color with the status.

- The current playback time and the total playback time appear above and below the progress bar.
- If there is no data to play, a **No file to play** warning appears.
- For a device that is not answering, **Last response Ns ago** appears and updates every second.
- The device's cumulative PING success rate appears, e.g. **PING 98.5%**. It is not shown before the first PING.
- Once the run of unanswered PINGs reaches the disconnect number, a badge such as **3 missed** appears.
  For the detailed figures and resetting them, see [PING statistics](manual:device-inspect#ping-통계).
- The rounded badge at the bottom right is **Power ON** or **Power OFF**.

### What you can do from a card {#카드-조작}

- **Play** / **Pause** — turns into **Pause** while the device is playing.
- **Stop** — stops playback. It is red while the device is playing.
- **Details ›** — pressing an empty spot on the card or the device name also opens device detail.
  A card that is not answering opens the same way.
  → [Device detail](manual:device-detail)

**Play** · **Pause** · **Stop** start out locked. Press **Unlock** in the header before using them.

### Playback control lock {#조작-잠금}

The cards' **Play** · **Pause** · **Stop** buttons and the `Space` shortcut are locked so that they are
not pressed by accident. Locked buttons are grey and the card shows a padlock icon. Pressing a locked
button or `Space` sends nothing to the device, and the **Unlock** button in the header flashes to show
where it is. Hovering over a locked button shows “Locked. Press Unlock in the header first.”

1. Press **Unlock** at the right end of the header. The button is highlighted and counts down the time
   left, such as **Unlock · 60s**.
2. Use the card buttons or `Space` within that time. Every command sent from a card resets the time to
   60 seconds.

The controls lock again when

- the time runs out;
- you press **Unlock** again (it locks at once);
- you leave the **Overview** screen (another menu or device detail);
- the program restarts (it always starts locked).

> [!NOTE]
> The lock only covers the playback controls on the **Overview** cards. **Stop all** in the title bar
> and `Esc`, **Scan devices**, opening device detail from a card, and the playback controls in device
> detail all work while the cards are locked. → [Stop all](manual:stop-all)

### Keyboard shortcut {#단축키}

With a card focused, `Space` toggles play/pause for that card — but only after **Unlock** in the header,
while time is left. While the cards are locked it sends nothing and the **Unlock** button flashes.
→ [Playback control lock](#조작-잠금)
`Tab` moves between cards. When a button inside the card (**Play** · **Stop** · **Details ›** and so on)
has focus, `Space` presses only that button — `Space` on **Stop**, for example, only stops.

> [!NOTE]
> `Space` only works on the **Overview** screen. It does nothing while the cursor is in an
> input field or a dialog is open.

On any screen, `?` (`Shift+/`) opens the **Keyboard shortcuts** window, which lists every shortcut
in the app grouped by screen. Close it with `Esc` and focus goes back to where it was. It does not
open while the cursor is in an input field or another dialog is open.

## Scan devices {#장치-검색}

The device list is built by sweeping a range of IDs.

1. Press **Scan devices**. The **Scan devices** dialog opens.
2. Enter a **Start ID** and an **End ID**. The defaults come from **Scan range** on
   **Setup › Connection**.
3. If you have a saved list, press **Range from saved list** to set the range to the lowest and
   highest saved ID.
4. Press **Start scan**.
5. The progress (**45% (5/11)**) and a per-ID log appear live.
6. When it finishes, a **Scan complete: N found** line is written at the end of the log.

- With **Close on completion** turned on, the dialog closes by itself when the scan finishes
  successfully. It stays open if the scan fails.
- **Copy log** puts the whole log on the clipboard. Paste it as-is when you ask for support.

> [!NOTE]
> While a scan runs, a **Cancel scan** button appears next to **Start scan**. Pressing it changes the
> button to **Cancelling…**, and the scan stops before it queries the next ID. The log ends with a
> line such as **Scan cancelled: 3 found so far (1520 ms) — the Overview list is unchanged**, and the
> device list on the **Overview** screen stays as it was before the scan. Devices found before the
> cancel are not added to it either.
> A scan started from this dialog is also cancelled when you close the dialog (with **Close** or
> otherwise). A scan that started by itself when the program opened keeps running after the dialog
> is closed and stays visible on the progress bar of the **Overview** screen. To stop it, press
> **Cancel scan** in this dialog.

If a value is wrong, **Start scan** is disabled and the reason is shown.

- **Enter a device ID from 1 to 254.** — when either field is empty or outside 1–254
- **Start ID can't be greater than end ID**

> [!NOTE]
> Device IDs are **1–254** in the **Scan devices** dialog, the [saved list](#저장-목록) and
> **Scan range** on **Setup › Connection** alike. 0 is this PC's own ID and 255 reaches every
> device at once, so neither can be a device's ID.
> → [Serial connection settings](manual:serial-connection#스캔-범위)

## Saved list {#저장-목록}

Save the scan result to a file and you can read the overview against the devices that
*should* be there, without scanning every time. The heading row has two buttons for it.

- **Save scan results to the saved list** — turns the devices found right now into the saved list.
  A device already saved (same ID) keeps its name if that name follows the three-part format below, and
  keeps its note. For 10 seconds after saving, **Undo** on the notification brings the previous list back.
  Saving again when nothing would change keeps **Undo** pointing at the list from before the first save.
  (Not available when there is no scan result, while a scan is running, or while the list is being saved.)
- **Edit saved list** — opens the **Edit saved device list** dialog.

When there is no saved list, or a saved device name is a default name (**Device 3** and the like) or
does not follow the format below, the **Edit saved list** button is highlighted in the caution colour
and a line under the heading row says why.

- **There is no saved list yet. Scan for devices, then create the saved list.**
- **Rename the devices in the ObjetName_Number_Tag format.**

Once every name is saved in the format, the highlight and the line go away.

### Device name format {#이름-형식}

Saved device names use the **ObjetName_Number_Tag** format (for example `Bear_01_A`):
three parts joined by `_`, none of them empty. A part may contain spaces.

In the editor you can edit the **ID** · **Objet name** · **Number** · **Tag** · **Note** columns
directly. The name is typed into three fields and joined with `_` when saved. A row with all three
fields filled shows the joined name as **Saved as: …**.

- Any `_` typed or pasted into a field is removed.
- An existing name in the format opens split into its three fields. A default name opens with all
  three fields empty.
- An existing name that does not follow the format is spread over objet name, number and tag in
  order (any extra parts go into tag, separated by spaces), and the row shows **Previous name: …
  — check how it was split and fill in any empty field.**

1. Use **Add row** to add a line, or **Remove** at the right of a line to delete it.
2. **Fill from scan** overwrites everything with the devices found by the current scan. Device names
   are split into the three fields by the same rules; notes are kept.
3. Press **Save**. A **Saved device list (N)** notification appears.

- If IDs collide, **Duplicate IDs: …** appears and you cannot save.
- If an ID falls outside 1–254, **Enter a device ID from 1 to 254.** appears and you cannot save.
- Pressing **Save** with an empty field saves nothing: **Row N has empty fields. Fill in the objet
  name, number and tag.** appears and the empty fields get a red border.
- Pressing a row's **Remove** shows **Removed row N** with **Undo** under the table. Press **Undo**
  before any other edit to put the row back in the same place.
- To clear the whole list, press **Clear saved list**. The list is cleared at once and the editor
  closes; a **Saved device list cleared** notice with **Undo** stays for 10 seconds. **Undo** saves
  the cleared list again.
- If you try to close with unsaved changes, the **You have unsaved changes** dialog appears.
  Choose **Keep editing** or **Discard**.

The same editor can also be opened from the **Saved device list** card on **Setup › Connection**.

## Missing devices {#누락-장치}

A device that is in the saved list but was not found by the last scan stays as a card with a
dashed border, and a yellow notice appears above the grid.

This is decided **only after a scan finishes**. While a scan is running (including the one that
starts by itself when the program opens), saved devices that have not been checked yet are not
shown as dashed cards or in the yellow notice, and are not counted in the **No response** chip.
When the scan ends, only the devices it did not find are marked as missing.

For example: **1 saved device(s) not found (ID 003)**

- The program retries automatically up to 3 times, 10 seconds apart.
  The second line of the notice shows **Retry 1/3 in 7s** or **Retry 1/3 — pinging…**.
- To check right away instead of waiting, press **Rescan now**. It does not use up a retry.
- When everything is found you get **All missing devices found**; if some are still missing at
  the end you get **Retries exhausted — N still missing**.
- If a saved ID is outside the scan range, **IDs outside the scan range: …** appears as well. In
  that case widen the scan range or use **Range from saved list**.

## When there are no devices at all {#빈-화면}

- When not connected, you get **Not connected to the USB receiver yet** with **Connect** and
  **View help** buttons. **Connect** takes you to **Setup › Connection**; **View help** opens the
  serial connection help.
- When connected but you have not scanned yet, you get **Connected. Ready to find your devices?**
  with a **Find devices** button and a few short tips. **Find devices** opens the same scan dialog
  as **Scan devices**.
- While a scan is running and nothing has been found yet, you get **Looking for devices… done/total**.
  This is the same when you have a saved list.
- If the saved list file cannot be read, you get **Couldn't read the saved list: …** together
  with an **Edit saved list** button.
