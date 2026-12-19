---
id: device-files
title: Device detail — Files and Motion files tabs
section: operate
order: 20
parent: device-detail
summary: Open and edit the settings files stored on the device in the Files tab, and send motion files to and from the device in the Motion files tab.
firmware: "Receiving and sending motion files requires chunked-transfer command support in the board firmware (listing already works)"
keywords: [files#장치-파일-고급, motion files#모션-파일, motion files tab#모션-파일, change file#모션-파일, motion transfer#전송-진행, transfer progress#전송-진행, send file#장치로-보내기, receive file#장치에서-받기, send#장치로-보내기, receive#장치에서-받기, progress#전송-진행, cancel transfer#전송-진행, retries#전송-진행, device files#장치-파일-고급, favorites#즐겨찾기, motor settings#모터설정-편집기, MT_ST#모터설정-편집기, schedule#즐겨찾기, MT_SC#즐겨찾기, undo#모터설정-편집기, save to PC#모터설정-편집기, save blocked#저장-차단됨, verify, CRC, 2MB]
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
5. **Save to device**, on the same row, writes them to the device.

With no file picked, the heading reads **No file selected** and nothing can be pressed.

### Favorites {#즐겨찾기}

Above the tree on the left are shortcut buttons for two files you open often. Each button shows
its name and file code on two lines.

- **Motor settings** / `MT_ST` — opens `Setting/MT_ST.TXT`. → [Motor settings editor](#모터설정-편집기)
- **Schedule** / `MT_SC` — opens `Setting/MT_SC.TXT`.

Pressing a button is the same as clicking that file in the tree, and it works even while the
`Setting` folder is collapsed. If the file is not in the device file list the button is off, and
hovering over it shows "… is not on the device." It is also off while the list is reloading.

### Motor settings editor (MT_ST) {#모터설정-편집기}

Opening `Setting/MT_ST.TXT` brings up a dedicated motor settings editor instead of the plain one.
The file has one motor per line, with ten comma-separated values (for example
`DXL2,4.7,CW,9000,715,3,2283,2053,1928,1`).

- The line holding the cursor is highlighted in the text, and its ten values appear in fields on
  one row below the text. From left to right the fields are **Board type**, **ID**, **Direction**,
  **Angle**, **Initial position (ADC)**, **Mode**, **min**, **ref_position**, **max** and
  **Init order**. Editing a field changes that line in the text right away. Commas and line breaks
  typed into a field are dropped, so the other fields never shift.
- Next to the **Angle** label is the value divided by 100 as an angle (for example `9000` → `90.00°`).
- On a line whose **Board type** is `DXL2`, the **Direction** and **Angle** fields are off; hovering
  over them shows "Not used by a DXL2 board."
- When a `DXL2` line has **Mode** `3`, a note under the fields reads "DXL2 mode 3 takes three ROBOTIS
  motor position values. They map to Min=ADC'0', ref_position=ADC'2048' and max=ADC'4095'."

The file name row has these extra buttons before **Verify** and **Save to device**:

- **Save to PC** — saves the current contents to a text file on the PC. The default name is
  `MT_ST.TXT`.
- **Load from PC** — loads a text file from the PC into the editor. Nothing is written to the device
  yet; press **Save to device** to apply it.
- **Copy all** — copies the whole contents to the clipboard.
- **Undo** / **Redo** (arrow icons) — step back or forward through one history of typing, field
  edits and loads from the PC. From the keyboard, `Ctrl+Z` undoes and `Ctrl+Y` or `Ctrl+Shift+Z`
  redoes. Opening another file, or reading the same file again, clears the history.

> [!SINCE 1.1.20]
> The favorite buttons and the motor settings editor are available since 1.1.20. In the same
> version **Verify** and **Save to device** moved to the file name row in every file editor.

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
4. On success the list is re-read automatically.

Two things are checked before sending.

- **The file exceeds the 2 MB limit.** — 2 MB is the most you can send at once.
- **Enter a valid file name.** — you cannot send if the name is empty or contains `/`, `\` or `..`.

### Transfer progress {#전송-진행}

When a transfer starts, a progress box opens above the two sections.
Its heading is **Receiving** or **Sending** followed by the file name (for example
**Sending — mt_01.csv**).

- Alongside the progress bar you get `bytes transferred / total bytes` as numbers.
- **Speed**, **Time remaining** and **Retries** are shown too. **Retries** counts only this transfer.
- **Cancel transfer** can be pressed at any time while the box is up. Pressing it after the
  transfer has already finished does not cause an error.

> [!NOTE]
> Cancelling midway through a send does not leave a half-written file on the device.

The transfer keeps going if you switch to another tab or screen. Meanwhile "Sending motion …%" or
"Receiving motion …%" shows under the left menu; click it to reopen that device's **Motion files**
tab. When you come back, the progress box, or the result that arrived in the meantime, is still
there. Only one transfer can run in the whole app at a time: while another device is transferring,
"A motion file transfer is running on another device." appears and **Receive** · **Send** stay
off until it finishes.

If a forced update gets ready during a transfer, the program does not restart until the transfer
ends → [Automatic checks](manual:app-settings#자동-확인)
