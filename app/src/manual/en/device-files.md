---
id: device-files
title: Device detail — Files tab
section: operate
order: 20
parent: device-detail
summary: Send motion files to and from the device, and open and edit the settings files stored on it.
firmware: "Receiving and sending motion files requires chunked-transfer command support in the board firmware (listing already works)"
keywords: [files, motion files#모션-파일, motion transfer#전송-진행, transfer progress#전송-진행, send file#장치로-보내기, receive file#장치에서-받기, send#장치로-보내기, receive#장치에서-받기, progress#전송-진행, cancel transfer#전송-진행, retries#전송-진행, device files#장치-파일-고급, save blocked#저장-차단됨, verify, CRC, 2MB]
screens: [device/files]
---

# Device detail — Files tab

The **Files** tab has two parts.

1. **Motion files** — sends and receives the motion files in the device's `Motion` folder.
2. **Device files (advanced)** — a collapsed area. Edits the small settings files on the device directly.

> [!WARNING]
> **Receive** and **Send** need the board firmware to support the dedicated chunked-transfer
> commands, and those commands are not in the real board firmware yet (today only the virtual
> device answers them). So both actions fail on a real device.
> Those two actions are the only parts that need firmware. Listing the files (**Refresh**) uses a
> command that has always existed and works on a real device. Seeing the list does not mean
> transfers will work. Ask your installer about the firmware schedule.

> [!SINCE 1.1.18]
> Motion file transfer and the transfer progress display have been available since 1.1.18.

## Motion files {#모션-파일}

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

If a forced update gets ready during a transfer, the program does not restart until the transfer
ends → [Automatic checks](manual:app-settings#자동-확인)

## Device files (advanced) {#장치-파일-고급}

Press the **Device files (advanced)** header to unfold it. This is where you open and edit the
small text files on the device (settings files and the like); it is not used in normal operation.

1. Pick a file from the tree on the left. If the list is stale, press **Refresh**.
   **Refresh** is off while you are not connected or a file is loading, saving or verifying.
2. The contents load into the **File content** box on the right.
3. Edit the contents.
4. **Verify** checks them against the contents on the device and shows the outcome in a
   **Verification result** dialog.
5. **Save to device** writes them to the device.

With no file picked, the heading reads **No file selected** and nothing can be pressed.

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
