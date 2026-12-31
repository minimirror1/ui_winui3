---
id: device-files
title: Device detail — Files and Motion files tabs
section: operate
order: 20
parent: device-detail
summary: Open and edit the settings files stored on the device in the Files tab, and send motion files to and from the device in the Motion files tab.
firmware: "Receiving and sending motion files requires chunked-transfer command support in the board firmware (listing already works)"
keywords: [files#장치-파일-고급, motion files#모션-파일, motion files tab#모션-파일, change file#모션-파일, motion transfer#전송-진행, transfer progress#전송-진행, send file#장치로-보내기, receive file#장치에서-받기, send#장치로-보내기, transfer reliability#전송-신뢰도, receive#장치에서-받기, progress#전송-진행, cancel transfer#전송-진행, resume transfer#이어받기, retries#전송-진행, device files#장치-파일-고급, favorites#즐겨찾기, motor settings#모터설정-편집기, MT_ST#모터설정-편집기, schedule#즐겨찾기, MT_SC#스케쥴-편집기, schedule editor#스케쥴-편집기, undo#파일-도구, save to PC#파일-도구, load from PC#파일-도구, file tools#파일-도구, review changes#변경-내용-확인, compare#변경-내용-확인, send with errors#변경-내용-확인, save blocked#저장-차단됨, verify, CRC, 2MB]
screens: [device/files]
---

# Device detail — Files and Motion files tabs

File work in device detail is split over two tabs.

1. **Files** — edits the small settings files on the device directly. → [Device files](#장치-파일-고급)
2. **Motion files** — sends and receives the motion files in the device's `Motion` folder. → [Motion files](#모션-파일)

On either tab, the **?** (**Help**) button at the right end of the tab row, or `F1`, opens that
tab's part of this page.

> [!SINCE 1.1.20]
> Since 1.1.20, motion file transfer has moved out of the **Files** tab into its own **Motion files**
> tab. The device files in the **Files** tab are no longer folded away; they are always shown.

## Files tab — Device files {#장치-파일-고급}

The **Files** tab holds just one area, **Device files**, shown as soon as you open the tab. This is
where you open and edit the small text files on the device (settings files and the like); it is
not used in normal operation.

1. Pick a file from the tree on the left. If the list is stale, press **Refresh** to the right of
   the **Device files** heading at the top of the tab. **Refresh** is off while you are not
   connected or a file is loading, saving or verifying.
2. The contents load into the **File content** box on the right.
3. Edit the contents.
4. **Verify**, on the file name row at the top right, checks them against the contents on the
   device and shows the outcome in a **Verification result** dialog.
5. **Save to device**, on the same row, does not write right away: it opens the
   [Review changes](#변경-내용-확인) dialog. Only its **Send** button writes to the device, after you
   have checked the changed lines.

With no file picked, the heading reads **No file selected** and nothing can be pressed.

### File editor toolbar {#파일-도구}

Whichever file you open, the top of the editor is the same two rows.

- **Title row** — the file name with its folder path dimmed after it (for example `MT_ST.TXT`
  `Setting/`) on the left, and **Verify** and **Save to device** on the right.
- **Tool row** — a command bar right under the title row. From the left it holds:
  - **Undo** / **Redo** (arrow icons) — step back or forward through one history of typing, field
    edits and loads from the PC. From the keyboard, `Ctrl+Z` undoes and `Ctrl+Y` or `Ctrl+Shift+Z`
    redoes. Opening another file, or reading the same file again, clears the history.
  - **Save to PC** — saves the current contents to a text file on the PC. The default name is the
    open file's name.
  - **Load from PC** — loads a text file from the PC into the editor. Nothing is written to the
    device yet; press **Save to device** to apply it.
  - **Copy all** — copies the whole contents to the clipboard. The button briefly shows a check
    mark once it is copied.

While a file is being read, every button in the tool row is off. If the read failed, **Save to PC**
and **Copy all** are off as well, and **Copy all** is off while the contents are empty.

> [!SINCE 1.1.20]
> Since 1.1.20 every file editor, plain text files included, has the tool row, and plain text
> files keep an undo/redo history too.

### Favorites {#즐겨찾기}

Above the tree on the left are shortcut buttons for two files you open often. Each button shows
its name and file code on two lines.

- **Motor settings** / `MT_ST` — opens `Setting/MT_ST.TXT`. → [Motor settings editor](#모터설정-편집기)
- **Schedule** / `MT_SC` — opens `Setting/MT_SC.TXT`. → [Schedule editor](#스케쥴-편집기)

Pressing a button is the same as clicking that file in the tree, and it works even while the
`Setting` folder is collapsed. If the file is not in the device file list the button is off, and
hovering over it shows "… is not on the device." It is also off while the list is reloading.

### Motor settings editor (MT_ST) {#모터설정-편집기}

Opening `Setting/MT_ST.TXT` brings up a dedicated motor settings editor instead of the plain one.
The file has one motor per line, with comma-separated values (for example
`DXL2,4.7,CW,9000,715,3,2283,2053,1928,1`). How many values a line has depends on the board type in
its first field.

The line holding the cursor is highlighted in the text, and its values appear in fields below the
text. The name under each field follows that line's board type. Editing a field changes that line in
the text right away. Commas and line breaks typed into a field are dropped, so the other fields never
shift.

| Board type | Fields | Field names (from the left) |
| --- | --- | --- |
| `RC` | 2 | Board type, ID |
| `AC` | 7 | Board type, ID, Sensor direction, Motion range, Initial position, Gear ratio, Sensor |
| `BLDC` | 9 | Board type, ID, Sensor direction, Motion range, Initial position, Gear ratio, Count, RPM, Sensor |
| `ZER` | 8 | Board type, ID, Rotation, Motion range, Initial position, Target speed, Accel count, Sensor (unused) |
| `AC2` | 10 | Board type, ID, Sensor direction, Motion range, Initial position, Ratio / multiplier, Reference point, Load (%), Board type, Sensor |
| `DXL` | 7 | Board type, ID, Origin direction, Motion range, Initial position, Origin (raw), Init order |
| `DXL2` | 10 | Board type, ID, Direction, Angle, Initial position, Mode, min, ref_position, max, Init order |

- **Board types not in the table** — the fields are named **Board type**, **ID** and **Field N** (N
  is the field number), and the format is not checked.
- **Number of fields** — there is one field for each value on the line. If values are missing, add
  the commas and values in the text. An empty line shows ten fields, all off.
- **RC lines** — the note "The RC initial position is fixed at 2048." appears under the fields.

**Editing the value fields**

- **Buttons** — pick the value by pressing a button for the direction fields (**CW** / **CCW**),
  **Sensor** (`0` / `1`), the second **Board type** of AC2 (`1` rotary / `2` linear) and the **Mode**
  of DXL2 (`1`~`4`).
- **Number fields** — `↑` / `↓` change the value by 1, or by 10 with `Shift`. The value stays between
  0 and that field's maximum. The arrow keys do nothing if the value is not a whole number.
- **Other fields are kept** — changing **Board type** or **Mode** changes only that one field; the
  values already in the other fields stay as they are.
- **Converted values** — a converted value appears next to some field names. For **Motion range** and
  **Angle** it is the value divided by 100 as an angle (`9000` → `= 90.00°`). On AC2, **Motion range**
  is an angle when the second **Board type** is `1` and `= … mm` when it is `2`. **Origin (raw)** on
  DXL is value ÷ 4095 × 360 (`1024` → `= 90.0°`).
- **Tooltips** — hovering over some fields explains them, for example "group.motor; the motor number
  is 1~30." on the DXL2 **ID** and "0 = not used, 1 = used." on **Sensor**.

**Unused fields**

A field that is not used is dimmed and off. Hovering over it shows why.

- **ZER** — the 8th field, **Sensor (unused)**: "ZER does not use this field."
- **DXL2** — depending on **Mode**, these fields are off and show "This mode does not use this field."
  **Init order** can be edited in every mode.
  - Mode `1`, `4`: **min**, **max**
  - Mode `2`: **Direction**, **Angle**, **ref_position**
  - Mode `3`: **Direction**, **Angle**

**Format check**

The line holding the cursor is checked as you type: the number of fields for its board type, a board
type in capitals, no spaces or empty fields, no decimal point outside the **ID**, number fields that
are whole numbers of 0 or more within range, valid values in the choice fields, and an **ID** written
as `group.motor` (with a motor number of 1~30 on DXL2).

- A wrong field gets a red border. Under the fields, up to two problems are listed and the rest are
  counted as "and … more". A line with no problem shows "Format is correct (… fields)".
- Blank lines, and lines whose board type is not in the table, are not checked.
- Unused fields are checked like the others, but a value other than 0 in an unused field is not an
  error by itself. If a field that is off has an error, fix it in the text.
- When the file has wrong lines, "… lines in the file have format errors." is shown as well.
- The check only reports; it never corrects a value. It does not block saving either. Instead the
  [Review changes](#변경-내용-확인) dialog warns you once more.

**DXL2 mapping preview**

On a `DXL2` line, a mapping preview appears below the value fields. It shows which encoder value
**Command 0**, **Command 2048**, **Command 4095** and the initial position end up at; a value that
cannot be computed shows as `—`. Above them is a description of the mode.

- Mode `1` — moves by **Angle** from **ref_position** in the set **Direction**.
- Mode `2` — moves from **min** to **max**.
- Mode `3` — commands 0, 2048 and 4095 map to **min**, **ref_position** and **max**.
- Mode `4` — moves half the **Angle** to each side of **ref_position**.

If **Mode** holds any other value, it shows "Not calculated: the mode is not 1~4." Warnings are added in these
cases:

- "Values outside the encoder range (0~4095) are clipped."
- "ref_position is not between min and max." — mode `3`
- "The angle is 0, so the motor does not move." — modes `1` and `4`

**CW** / **CCW** here do not mean clockwise and counterclockwise: they are the direction in which the
encoder value rises (**CW**) or falls (**CCW**).

Saving to and loading from the PC, Copy all and Undo are in the [tool row](#파일-도구).

### Schedule editor (MT_SC) {#스케쥴-편집기}

Opening `Setting/MT_SC.TXT` brings up a dedicated schedule editor. This file is the operating hours
stored on the device: lines 1–7 are Monday to Sunday, and each line holds three values,
`open,close,open flag` (for example `10:00,22:00,1`). The open flag is `1` for open and `0` for
closed.

- **Day gutter** — left of the text, each line shows its day (**Mon** to **Sun**). From line 8 on
  it shows the line number instead.
- **Reading of each line** — right of the text, on the same row, is how the line was read: for
  example `10:00 ~ 22:00` with **Open**, or **Closed**. A closed line that still carries times gets
  a "(… ~ … kept)" mark, meaning those times are left as they are. A line in the wrong format shows a
  red ✕ and the reason (for example "Close is earlier than open. Hours past midnight are not
  allowed."), and a line that is safer to fix gets an orange warning (for example a one-digit time,
  spaces around a comma, or `00:00~00:00`). A day missing from lines 1–7 shows **Missing**, and
  lines from line 8 on show "Unused line".
- **Values row** — below the text, "Values on line … (…)" shows the line holding the cursor, with
  **Open** and **Close** fields (24-hour `HH:MM`) and a **Closed** switch. They rewrite only that
  value on that line and leave every other character (spaces, line breaks and so on) alone. The row
  is off when the cursor is on line 8 or later, or on a line without three values.
- **Summary** — under the values row is a summary with the days grouped (for example
  `Mon~Fri open 10:00 ~ 22:00 · Sat~Sun closed`). Errors and warnings add "… errors" and
  "… warnings" next to it.
- **File-wide notes** — a BOM character at the start of the file, lines past line 7, or an empty
  file are reported separately under the summary. A file that cannot be read as a schedule shows
  "This cannot be read as weekly operating hours. Only the raw text can be edited." and the values
  row is off.

> [!NOTE]
> This editor only edits the file; it never sends the operating hours command. To change the
> store's hours, send them to the device from the [Operating hours](manual:operating-hours) screen.
> The bottom of the editor says the same.

> [!WARNING]
> Opening this file on a device with an active [date exception](manual:date-override) shows “This device
> has an active date exception. The saved MT_SC.TXT will be set back to the exception value at the next
> automatic re-check.” above the editor. Saving is not blocked, but ACC puts the exception value back at
> the next check. Saving to such a device also shows the same sentence as a notification. To change the
> value for that date, edit the exception on the **Date exceptions** tab.

Lines in the wrong format do not block saving. Instead the [Review changes](#변경-내용-확인) dialog
marks them and asks once more.

### Review changes {#변경-내용-확인}

**Save to device** opens a "Review changes to …" dialog. It is the same dialog in every file
editor, and nothing is written to the device until you press its send button. Closing it with
**Cancel**, the ✕ at the top right or `Esc` sends nothing.

- **Side by side** — the left side is **On the device** (with the time it was read, "read at …"),
  the right side is **To send**. Changed lines are tinted on both sides, and the changed characters
  inside them are marked. A line that exists on one side only leaves a hatched gap on the other. The
  schedule file (`MT_SC`) shows days instead of line numbers.
- **Change counts** — at the top are the numbers of `~` changed, `+` added and `−` removed lines (for
  example "~… changed"). A line where only whitespace changed is marked "Whitespace only", with spaces
  shown as `·` and tabs as `→`. A change to just the final line break or the BOM is marked too.
- **Moving between changes** — the up and down arrows (**Previous change** / **Next change**) next to
  "Change … of …" step through the changes.

The dialog changes with the situation:

- **The schedule file has format errors** — an orange warning "… lines cannot be read." appears, and
  a red ✕ marks the day of each such line. The send button becomes **Send with errors**.
- **The motor settings file has format errors** — an orange warning "… lines cannot be read." and
  "The device may ignore these lines or read their values incorrectly." appears, and a red ✕ marks
  the number of each such line. The send button becomes **Send with errors**.
  → [Format check](#모터설정-편집기)
- **Nothing changed** — the dialog says "Nothing has changed." and the focus starts on **Close**. To
  write the file anyway, press **Send again anyway**.
- **Over 2,047 bytes** — a red warning appears and the file cannot be sent. Shorten the contents and
  open the dialog again.
- **While sending** — the button reads **Sending…** and the dialog cannot be closed. Pressing the button
  again does not send twice. If the save has 3 packets or more and lasts longer than 0.4 seconds, "Saving
  file" with the packet count, the percent and a thin progress bar appears to the left of the buttons. It
  says the same as the [progress row](manual:getting-started#sidebar-traffic) in the left menu, and if the
  save fails, "Saving file — failed" shows for about 4 seconds.
- **On success** — the dialog closes and the **Save to device** button briefly shows a check mark.
- **On failure** — the dialog stays open with the error (**Details** shows more). Check the cause,
  then send again or **Cancel**. → [Save failed or save blocked](manual:troubleshooting#파일-저장-실패)

> [!SINCE 1.1.20]
> The favorite buttons, the motor settings and schedule editors and the Review changes dialog are
> available since 1.1.20. In the same version **Verify** and **Save to device** moved to the file
> name row in every file editor.

### Save blocked {#저장-차단됨}

If the contents were truncated while being read, or the read failed outright, a yellow warning
box shows **Save blocked** and **Save to device** is disabled.

> [!WARNING]
> This is a safety guard. Saving truncated contents would wipe the tail of the original file on
> the device. When you see the warning, press **Refresh** to re-read the file and only save once
> the warning is gone.

> [!SINCE 1.1.17]
> Blocking the save of a truncated file has been in place since 1.1.17. The same version also raised the
> settings-file chunk size from 512 to 2048 bytes, but that part only takes effect once the
> device firmware is updated as well.

## Motion files tab {#모션-파일}

The **Motion files** tab has two sections, **Receive from device** and **Send to device**. The
**Change file** button on the **Playback** tab opens this tab too.

> [!WARNING]
> **Receive** and **Send** need the board firmware to support the dedicated chunked-transfer
> commands, and those commands are not in the real board firmware yet (today only the virtual
> device answers them). So both actions fail on a real device.
> Those two actions are the only parts that need firmware. Listing the files (**Refresh**) uses a
> command that has always existed and works on a real device. Seeing the list does not mean
> transfers will work. Ask your installer about the firmware schedule.

> [!SINCE 1.1.18]
> Motion file transfer and the transfer progress display have been available since 1.1.18.

### Receive from device {#장치에서-받기}

1. Press **Refresh** to re-read the list. Opening the tab reads it once automatically.
2. Pick one file from the list. Its size in bytes appears on the right.
3. Press **Receive**.
4. If the contents pass the CRC32 check, the file is downloaded to the PC.

If the check does not match, the reason appears in red along with both CRC values
(`host: 0x… / device: 0x…`). The file is not saved in that case. Nothing is saved if you
cancel either.

### Send to device {#장치로-보내기}

1. Press **Choose file** and pick a file on the PC.
2. Check the **File name**. The file is stored in the device's `Motion` folder under this name.
   You can change the name if you need to.
3. Press **Send**.
4. If the device already holds data, you are asked how to send. → [Resuming](#이어받기)
5. On success the list is re-read automatically.

Two things are checked before sending.

- **The file exceeds the 2 MB limit.** — 2 MB is the most you can send at once.
- **Enter a valid file name.** — you cannot send if the name is empty or contains `/`, `\` or `..`.

### Transfer reliability {#전송-신뢰도}

Once you pick a file with **Choose file**, the **Transfer reliability** panel appears above the **Send**
button. It sets how much extra time a transfer may spend on getting through a poor radio link. It does
not apply to **Receive**.

- The slider has five levels: **Fast** · **Balanced** · **Careful** · **Safe** ·
  **For a very poor link**. The left end is **Less time**, the right end **More success**. If you do not
  choose, it is **Balanced**.
- The table gives the **Estimated time** and **Estimated success** for each **Assumed radio link**
  (**Good** · **Poor** · **Very poor**, 0 · 20 · 30% lost). When there is practically no chance of
  success, the time reads **—**. These are estimates, not a measurement of the current link, and they do
  not apply to virtual mode.
- **Transfer settings at this level** lists:
  - **Sent at a time** — the size, the number of radio frames it is split into, and how many times in all
  - **Gap between radio frames (without XBee send reports)**
  - **Wait for receipt (ACK)** · **Wait for the device's answer**
  - **Attempts without an answer**

When frames are addressed to one device, each radio frame waits for the XBee send report (TX Status)
before the next one goes out. The gap shown applies when frames are sent to all devices (broadcast) or no
send report arrives.

### Resuming a transfer {#이어받기}

When a transfer is cut off or cancelled, the device keeps the part it received, even across an MCU
reboot. When you **Send** the same file under the same name again, the program first checks what is
left on the device and, if there is something, opens **Resume the transfer?**. Nothing is sent before
you answer.

- The window shows how much is on the device, in bytes and as a percentage.
- **Resume** — sends only the remaining part. This is the default.
- **Start over** — deletes the part left on the device and sends from the beginning.
- **Cancel** — sends nothing. The part on the device stays there.

Other windows can appear depending on the situation.

- **The device already has this file** — a file with the same contents is already stored. Press
  **Don't send** to finish, or **Send again** to send it anyway.
- **Delete the other transfer data on the device?** — the device keeps only one unfinished transfer. If
  data of another file is left, it has to be deleted before the new file can be sent. Files already
  stored are not deleted.
- **This transfer cannot be resumed** — the data left on the device differs from the file you picked. It
  has to be sent from the beginning.

A file of the same name already on the device stays as it is while the new one arrives. The new file
replaces it only after everything has been received and has passed the CRC32 check.

> [!NOTE]
> The device must support the resume command. A device that does not is sent the file from the
> beginning without asking.

### Transfer progress {#전송-진행}

When a transfer starts, a progress box opens above the two sections.
Its heading is **Receiving** or **Sending** followed by the file name (for example
**Sending — mt_01.csv**).

- Alongside the progress bar you get `bytes transferred / total bytes` as numbers.
- **Speed**, **Time remaining** and **Retries** are shown too. **Retries** counts only this transfer.
  When resuming, the bar starts filled to what the device already had, and speed and time remaining are
  worked out only from what is sent this time.
- **Cancel transfer** can be pressed at any time while the box is up. Pressing it after the
  transfer has already finished does not cause an error.

> [!NOTE]
> Cancelling midway through a send does not leave a half-written file in the list. A device that supports
> resuming keeps the received part separately; one that does not deletes it.

The transfer keeps going if you switch to another tab or screen. Meanwhile the progress row at the bottom
of the left menu shows "Sending motion" or "Receiving motion" with the percent, a thin progress bar, the
device name and `bytes transferred / total bytes`; click it to reopen that device's **Motion files** tab.
Listing files and reading, saving and verifying a file on the **Files** tab show their progress in the same
place when they take many packets → [Progress row](manual:getting-started#sidebar-traffic)

When you come back, the progress box, or the result that arrived in the meantime, is still
there. Only one transfer can run in the whole app at a time: while another device is transferring,
"A motion file transfer is running on another device." appears and **Receive** · **Send** stay
off until it finishes.

If a forced update gets ready during a transfer, the program does not restart until the transfer
ends → [Automatic checks](manual:app-settings#자동-확인)
