---
id: operating-hours
title: Operating hours sync
section: setup
order: 30
summary: Load the operating-hours schedule from the server, edit it, send it to the devices and compare it with what the devices hold.
keywords: [operating hours, opening hours, business hours, open, close, closed, schedule, pick days#서버-마스터-스케줄, apply to days#서버-마스터-스케줄, weekdays#서버-마스터-스케줄, undo#서버-마스터-스케줄, timeline#서버-마스터-스케줄, load from server#서버-마스터-스케줄, push to server#서버-마스터-스케줄, send schedule#장치에-보내기, send to this device#장치에-보내기, send to all#장치에-보내기, re-read#장치-값-다시-읽기, last read#장치-값-다시-읽기, compare#장치와-비교, mismatch#장치와-비교, weekly schedule, exception active#예외-적용-중, update the weekly baseline#예외-충돌, exclude from exception#예외-충돌]
screens: [setup/hours]
---

# Operating hours sync

**Setup › Operating hours** is the screen for business hours per day of the week.
One table holds the **Server master schedule** in its left column and the **Schedule stored on device**
in its right column. The buttons that write (**Push to server**, **Send to this device**, **Send to all**)
and the compare buttons sit in the action bar at the bottom, which stays in view as you scroll.
Opening the screen loads the server schedule once automatically.

The **Weekly schedule** · **Date exceptions** buttons at the top switch between two views. This page
covers the **Weekly schedule**. For hours that differ on particular dates only, such as a closure or a
short day, see [Date exceptions](manual:date-override). The number next to **Date exceptions** counts
the exceptions that are turned on and have not ended yet. Edits in the **Weekly schedule** stay as they
were when you look at **Date exceptions** and come back.

> [!NOTE]
> The weekly schedule reaches devices **only when you press a button**. The program does not send the
> weekly schedule to the devices on its own — not when it starts and not at any set time. After changing
> the server values, press **Send to this device** or **Send to all** under
> [Sending to devices](manual:operating-hours#장치에-보내기).
> The one exception is a date exception you registered yourself on the **Date exceptions** tab: ACC
> changes that weekday's line on the devices for the date and puts the weekly baseline back afterwards.
> → [Date exceptions](manual:date-override)

> [!SINCE 1.1.11]
> Saving operating hours to the server has been available since 1.1.11.

## Server master schedule {#서버-마스터-스케줄}

The left column, with the **SERVER · UI** badge. These values are the reference.

1. Press **Load from server** to fetch the server values. If you have already edited some days,
   **Replace with the server's hours?** asks first: **Load** replaces your edits with the server values,
   **Cancel** changes nothing.
2. In the **Set several days at once** box right above the table, **enter the time first**: the **Open**
   and **Close** time. To make days closed instead, turn on the **Apply as closed** switch, which
   disables the time fields. If the box is collapsed, press **Set several days at once** to expand it; collapsing it
   keeps what you entered. To reuse a day's hours from the table, open that row's **⋯** menu and
   press **Use these hours for other days**.
3. Under **Apply to**, press every day that should get that time. Press a day again to deselect it.
   Under **Quick pick**, **Weekdays** · **Weekend** · **Every day** replace the picked days with that set.
4. Press **Apply to selected days**. The rows of the days you picked change to the time you entered,
   and days you did not pick stay as they are.
5. Press **Push to server** to upload what you changed.

If the days need different times, repeat steps 2–4 for each time. To change just one day you can
also edit its **Open** and **Close** time, or its **Closed** switch, in the table directly.

- **Apply to selected days** works once a time (or **Apply as closed**) is set and at least one day
  is picked. It does not work while loading from the server or while **Push to server** is running,
  and a line says why. What the server returns replaces the whole table, so a change made in that
  time would be lost; the **Open**, **Close** and **Closed** cells of the table are off for the same
  time. It works again when that ends.
- After applying, the picked days are deselected and the time you entered stays. To use the same
  time on more days, just pick those days again.
- **Apply as closed** makes the picked days closed. Applying a time to a day that was closed opens
  it again.
- If **Open** and **Close** are typed as the same time, **Apply to selected days** stays off. If the
  two times of a day in the table become the same, a message naming that day appears under the table, and
  **Push to server** and the two buttons in the Sending to devices section below stay off until you
  change a time or turn **Closed** on. A device reads 00:00–00:00 as closed, not as open 24 hours,
  so a closed day is set only with **Apply as closed** or the **Closed** switch in the table.
- Applying changes only the table on screen. Saving to the server takes **Push to server**, and
  writing to the devices takes a press on a button in the Sending to devices section below.
- Operating hours cannot run past midnight. A **Close** time earlier than the **Open** time (for
  example 10:00–02:00) cannot be sent. Typed into the **Set several days at once** box, such a time keeps
  **Apply to selected days** off and shows **Open must be earlier than close, and both within
  00:00–23:59. Hours that run past midnight cannot be sent.** If a day in the table has such hours
  (also when they were loaded from the server like that), that row's time fields get a red border
  and the same message appears under the table with the days in front, as in **Mon, Tue: Open must
  be …**. **Push to server** and the two buttons in the Sending to devices section below stay off
  until you fix the time or turn **Closed** on.
- Times are written only in 24-hour form, 00:00–23:59. A value that does not fit, such as 24:00,
  stays in the field as typed and **Enter the time as HH:MM (00:00–23:59)** appears (in the table it
  shows right under that row, after the field name, as in **Open: …**). **Apply to selected days**,
  **Push to server** and the device send buttons are all off meanwhile.

What you have changed shows on a line above the table, such as **2 day(s) edited**, and each edited
day gets a bar at the left of its row. Only days that differ from the server values last loaded or
saved are counted.

- **Undo** (Ctrl+Z) — steps back one edit. Changes made one after another to the same time field go
  back in one step. Ctrl+Z only works while the cursor is in the left column.
- **Revert all** — puts every day back to the server values last loaded or saved. If you pressed it
  by mistake, **Undo** brings the edits back.
- **Revert this day** in a row's **⋯** menu — puts just that day back to its server value.
- A successful load or **Push to server** clears what can be undone. None of the three works while a
  load or push is running.

Edits are saved only when you press **Push to server** in the action bar at the bottom
(**Edits are saved only when you push them to the server**). If you try to leave the screen with
unsaved edits — through another Setup tab, the menu on the left, or a link in the help sheet —
**You have unsaved changes** asks first. **Leave** discards the edits, **Cancel** keeps them on screen.
Closing the program window or using the buttons in the title bar at the top does not ask, so push
first.

When the window is wide enough, each day also gets a 0–24 h bar (the timeline) to the right of the
table. The thick bar is the hours showing in the left column right now; the thin line under it is
the hours read from the device (absent until the device has been read). Where the two differ, the
thin line turns to the warning color. A day whose **Close** is earlier than its **Open** shows its
bar in two pieces, in the warning color. It is a picture only — values are changed in the table's
fields. In a narrow window the timeline is not shown.

One line under the title gives the store name · **Store ID** (read-only) · time zone ·
**Modified {date}**, and ends with where the values came from.

- **Loaded from server** — fetched straight from the server.
- **Loaded from cache** — the server could not be reached, so values fetched earlier are
  shown. They are marked with a gray box, so do check them.
  The cache is kept per configured store (the store selected in server settings). If you switch
  stores while the server is unreachable, that store has no cache, so **Couldn't load from the server** appears.
- **Saved to server · 14:05** — when **Push to server** last succeeded. It stays until the next load.
- **Couldn't load from the server** — no values came from the server or the cache. The table keeps the
  values it had, and hovering over the text shows the detailed reason.

If no store has been picked yet you get this instead.

> **No store is selected. Pick a store in Store & server settings and save.**

In that case pick a store in
[Store and server connection settings](manual:server-setup#서버-선택), press **Save**, and come back.

## Schedule stored on device {#장치-저장-스케줄}

The right column, with the **DEVICE** badge.
It holds the operating hours read from the selected device and is read-only, so values cannot be
edited here. Each row sits beside the same day in the left column.

- **Range** — enter the ID range of the devices to work with (the device ID range) in the two fields.
- **Device ID to read** — pick the ID of the device to read (`#03`) from the list. The list holds
  every ID in the **Device ID range** and follows it when the range changes. Picking one reads that
  device right away. It only reads — nothing is sent to the device.
- **‹** / **›** — step to the previous or next ID in the list. Stepping to a device reads it right
  away.
- **Re-read** — reads the stored operating hours of the device you are looking at once more.
  See [Re-reading a device](manual:operating-hours#장치-값-다시-읽기) below.
- The badge next to the ID is the result of reading the device.

| Badge | Meaning |
|-------|---------|
| **Not read yet** | This device has not been read yet |
| **Match** | Same as the server values |
| **Mismatch** | Different from the server values |
| **No response** | The device is not answering |
| **Device error** | The device answered the read request with an error |
| **Nothing stored** | The read worked, but the device holds no operating hours yet |

Days that differ from the server values have their row highlighted, and each differing cell is
marked **≠**. The table's third column is the **Closed** column.

- A closed day — the **Open** and **Close** cells show `—` and the **Closed** cell shows **Closed**. If the
  left column has that day open, **Closed** is marked **≠**.
- An open day that differs from the server values — the **Closed** cell names what differs, such as
  **Close time differ**.
- An open day that matches — the **Closed** cell shows `—`.
- A day with no value — the times show `--:--` and the **Closed** cell is empty.

The values compared are the ones in the left column right now (what a send would write), so editing
them updates the marks at once.

### Days with an active date exception {#예외-적용-중}

When a [date exception](manual:date-override) holds one of this device's weekday lines, that day is not
counted as a **Mismatch** even though it differs from the server values: ACC puts the weekly baseline
back on that line once the exception is over.

- An **Exception active N** badge appears next to the ID. N is the number of days the exceptions hold.
- Those day rows are blue, and the **Closed** cell shows the exception date, such as **Exception 12/25**
  (**Closed · exception 12/25** for a closure). In a wide window the thin timeline line is blue instead
  of the warning colour.
- If only the exception days differ, the status badge reads **Match**. If other days differ too, the
  number of those days follows **Mismatch**.
- Above the table, a note starting “The … lines carry a date exception. They differ from the server
  schedule but are not mismatches.” appears with a **View date exceptions** link, which opens the
  **Date exceptions** tab.

Pressing **Send to this device** or **Send to all** for such a device asks how to send before anything
goes out. → [Sending to a device with a date exception](#예외-충돌)

### Re-reading a device {#장치-값-다시-읽기}

The **Re-read** button (Re-read device) above the table reads the stored operating hours of the device you
are looking at one more time. It reads the device's schedule file `Setting/MT_SC.TXT` and only reads —
nothing is written to the device. Press it to check
the values against the server again, or to check a device that did not answer before.

- While it reads, the button is off and its icon spins. It is also off while **Send to this device**,
  **Send to all** or a comparison is running.
- **Last read 14:03:07 · MT_SC.TXT** under the table is when that device was last read and the file
  that was read; the time is this PC's local time. A read that failed is stamped too. Switching to another device clears the time and the
  values in the table until that device has been read.
- If the table is still empty after a read, one line under the table says why.

| Message | Meaning |
|---------|---------|
| **The device did not respond. Check the connection and the device ID.** A reason such as `Not connected to a serial port` may follow | No answer in time, or no connection to the device |
| **The device answered the read request with an error.** · text from the device | The device answered, but with an error |
| **This device has no operating hours stored yet.** | The read worked, but there are no stored days |

These messages only report what the read found. Writing to a device takes the two buttons in the
**Sending to devices** section below.

### Sending to devices {#장치에-보내기}

The two buttons in the action bar at the bottom. These two buttons are the only way to write
operating hours to a device, and they send only when pressed.

- **Send to this device** — writes the server schedule to the one device you are looking at.
- **Send to all** — writes it to every device in the **Device ID range**. It does not send at once:
  a confirmation dialog first shows the range (for example **Send to devices 1–10?**), how many
  devices that is and the seven days that will go out, and says
  **Edits not yet pushed to the server are sent as well.** when there are unsaved edits. Only the
  button with the count on it, such as **Send to 10 device(s)**, sends; **Cancel** or Esc sends nothing.

What gets sent is the values currently showing in the left **Server master schedule** column.
Edits you have not saved with **Push to server** are sent as they are.

Sending works **only after the operating hours have been loaded from the server**. Before the first
load, while one is running, or when it failed, both buttons are off and a note under them gives the
reason, with a **Load from server** button (with edited days, that button also asks
**Replace with the server's hours?** first). The default hours (09:00–22:00) or earlier values on
screen are never sent in that state. A schedule loaded from the server, or shown as
**Loaded from cache**, counts as loaded, and edits you make after that are sent as they are. If
loading again or **Push to server** fails, the buttons go off again — press **Load from server**
to retry.

The two buttons are also off while a day in the **Server master schedule** has the same **Open** and
**Close** time, and a note under them says so. The same goes for a day that runs past midnight or
outside 00:00–23:59, or a time field in the wrong format. Change that day's time or turn **Closed** on
and they work again.

The result shows up like this.

- **Send to this device** — one line under the action bar gives the result: **Applied to #03 · 14:05**, with
  the time it was sent, if it went in, **Could not send to #03** if the confirmation value (checksum) the device returned does
  not match what was sent or communication failed. Hover over the line to see the device's original
  reply (`OK`, `Checksum mismatch.` and so on). The device is then read back and the
  badge next to the ID changes to **Match**, **Mismatch** or **No response**.
- **Send to all** — while it runs you get a **Batch send in progress…** hint and a progress bar,
  and when it ends the number of devices that succeeded and the finish time are shown, as in
  **Applied to 3/5 devices · 14:05**. The device you are looking at is read back here too, to
  refresh its badge.

If some devices fail, the rest are still sent. The ones that failed are listed after **Failed:** as
ID chips such as `#03`. Press a chip to select and read that device, then send to it again with
**Send to this device**. The chips are cleared when the next **Send to all** starts.

> [!WARNING]
> **Send to all** overwrites every device in the range. Before sending, check that the values in
> the left column are right and that **Device ID range** is the range you intended.

### Sending to a device with a date exception {#예외-충돌}

If a [date exception](manual:date-override) is active on any device you are sending to, nothing goes out
yet: the **This device has an active date exception** dialog (**N devices have active date exceptions**
for several) opens first. For **Send to all** it takes the place of the usual confirmation. It lists the
**Affected exceptions** and offers two options.

- **Update the weekly baseline, keep date exceptions** (**Recommended**, selected from the start) — the days
  without an exception get the server weekly schedule, and the lines an exception holds keep the exception
  value. The weekly baseline (restore value) used after the exception becomes this server schedule.
- **Overwrite with the server weekly schedule and exclude this device from the exceptions** (**…exclude
  those devices from the exceptions** for several) — all seven days get the server weekly schedule. The
  device leaves those exceptions, so ACC does not put the exception value back over it. The exception on
  the **Date exceptions** tab shows **Excluded from exception (manual send …)**, and **Include again**
  undoes that until the exception is over.

Only **Send with the selected option** sends; **Cancel** or `Esc` sends nothing. Both options send with
SET_OPERATE_TIME and then re-read `MT_SC.TXT` to confirm. Devices without an exception get the server
weekly schedule as usual.

### Comparing with devices {#장치와-비교}

The two compare buttons in the action bar at the bottom. They only read from the devices and write
nothing.

- **Compare this device** — reads one device and matches it against the server values.
- **Compare all** — reads every device in the range, one after another. While it runs you get a
  **Batch compare in progress…** hint and a pulsing bar. Which device it has reached
  is not known, so the bar shows no percentage.

The result appears in a dialog.

- One device: **Device #03 comparison result**
  - If everything matches: **Device schedule fully matches the server.**
  - If not: **Differences found in N day(s).** followed, per day, by **Server (UI)** ·
    **Device** · **Differences** (**Closed status** / **Open time** / **Close time**).
  - If the device's time zone offset differs from the one a send would write now (a DST change,
    say), it is a mismatch even when every day matches: a line names both offsets, along with
    **Days match, but the time zone offset differs**. A day the device did not report shows
    **No device data** under the differences.
  - If it cannot be reached: **Failed to communicate with the device.**
- All devices: **Device comparison results (batch)** — with a summary below it such as
  **3 / 5 match · 1 mismatch · 1 no response**.

**Close** closes the dialog. After **Compare all**, a **Last full comparison · 21:03:15** line with one
chip per device (✓ match · ≠ mismatch · ✕ no response) stays under the action bar once the dialog is
closed. Press a chip to select and read that device, or **Show results** to open the dialog again.

> [!TIP]
> The quickest routine check is **Compare all** → look only at the devices that differ →
> **Send to all**.
