---
id: wallpaper
title: Wallpaper
section: setup
order: 50
screens: [setup/wallpaper]
since: 1.1.20
summary: Change the store PC's Windows wallpaper to a photo on the PC, or build a 1–6 photo collage on a phone on the same store Wi-Fi and apply it straight away.
keywords: [wallpaper, desktop background, background, choose photo#pc-사진, fit#맞춤-방식, fill#맞춤-방식, span#맞춤-방식, undo#복원, restore previous wallpaper#복원, backup#복원, save folder#저장-폴더, administrator policy#정책-잠금, phone upload#휴대폰-업로드, collage#콜라주, firewall#방화벽, LocalSubnet#방화벽, 48123#고급, port#고급, UAC#uac, acc-elevate.exe#uac, unknown publisher#uac, upload QR#업로드-qr, session#업로드-qr, Wi-Fi QR#wifi-qr, Wi-Fi password#wifi-qr, Credential Manager#wifi-qr, do not save password#wifi-qr, crop#콜라주, reorder#콜라주, HEIC#콜라주, phone not connecting#연결-안-됨, guest Wi-Fi#연결-안-됨]
---

# Wallpaper

**Setup › Wallpaper** changes this PC's Windows wallpaper. There are two ways to do it.

- The **PC wallpaper** card: pick one photo on the PC and it is applied at once. → [Choosing a photo on the PC](#pc-사진)
- The **Upload photos from a phone** card: scan a QR code with a phone on the same store Wi-Fi, choose
  1–6 photos on the phone, build a collage and apply it. → [Uploading photos from a phone](#휴대폰-업로드)

If [LAN web control](manual:lan-web) is on, the admin web can change the wallpaper too.
→ [Wallpaper in the admin web](manual:lan-web#웹-바탕화면)

> [!NOTE]
> Photos stay on this PC. Phone photos travel over the store network straight to this PC and never
> pass through an external server.

## Choosing a photo on the PC {#pc-사진}

Press **Choose photo on PC…** and pick a JPG, PNG, BMP or WebP photo. It is applied as the wallpaper
**straight away** with the fit currently selected; there is no separate apply button. HEIC photos from a phone
cannot be picked on the PC, so use the [phone upload](#휴대폰-업로드) for those.

Under the preview at the top of the card, one line sums up the current state:

- the **Primary monitor** resolution, the **Fit**, the photo that is **Current**ly applied, and
  **Same on all monitors** when every monitor shows the same picture.
- The **Applied · today 14:03** pill in the top-right corner is when the wallpaper was last applied. If applying fails it
  turns into **Change failed**.

If the photo cannot be opened, the card says so and asks you to choose another file.

### Fit {#맞춤-방식}

**Fit** is one of **Fill**, **Fit**, **Stretch**, **Center**, **Tile** or **Span**. These are the same names as in
Windows' own wallpaper settings, and the choice is applied to the current photo as soon as you pick it.

- On a monitor whose aspect ratio differs from the photo, Windows crops from the centre.
- **Span** stretches one photo across all monitors. Every other fit puts the same photo on each monitor.

### Undo and restoring the previous wallpaper {#복원}

After a photo is applied, a **Wallpaper changed.** toast appears with an **Undo** button for 10 seconds.
**Undo** goes back to the photo it replaced, or, if there was none, to the backup described below.

The first time ACC changes the wallpaper, it keeps one backup of the wallpaper you had before.
**Restore previous wallpaper** goes back to that backup (its date is shown) and then says
**The previous wallpaper has been restored.** Without a backup the button is off and the card says there is
no backup to restore.

### Save folder {#저장-폴더}

The photos ACC applied, their previews, the earlier photos that Undo goes back to and the copy of the original
wallpaper are all kept in the **Save folder**. The card shows its path, and **Open save folder** opens it in File Explorer.

### When the wallpaper cannot be changed {#정책-잠금}

If a company policy locks the wallpaper, the card says that an administrator policy locks wallpaper changes and to
contact IT, and photo selection, fit and restore are all turned off. ACC cannot lift this lock; ask your IT staff
to remove the policy.

## Uploading photos from a phone {#휴대폰-업로드}

This PC opens a small upload server on the store network, and the phone reaches it through a QR code and sends
the photos. The bottom of the card says **10-minute session · one phone · no external server**.

- **The phone must be on the same store Wi-Fi as the PC.** It cannot connect over LTE/5G. The top of the card
  says this and shows the PC's current address, adapter and port.
- Phone upload works only in the app installed on Windows.

The steps are:

1. Allow the [firewall](#방화벽) once. No QR code appears until it is allowed.
2. Connect the phone to the store Wi-Fi, if needed by scanning the [Wi-Fi QR](#wifi-qr).
3. Scan the [upload QR](#업로드-qr) to open the page in the phone's browser.
4. [Build and apply the collage](#콜라주) on the phone.

### Allowing the firewall {#방화벽}

The **Windows Firewall** row shows whether the phone can reach this PC. It is checked live every time you open the
tab, press a button or bring the window back to the front, and **Check again** checks it on demand.

| Shown | Meaning |
|---|---|
| **Allowed** | ACC's allow rule is in place. The time of the check and **LocalSubnet** are shown with it. |
| **Turned off** | The firewall is off, so no allow rule is needed. |
| **No allow rule** | Not allowed yet. |
| **Block rule present** | Windows has a rule blocking ACC. **Allow in firewall** removes the block rule and adds an allow rule. |
| **Outdated rule** | The rule no longer matches the install path or port, for example after an automatic update moved the app. Allow it again. |
| **Cannot check** | The firewall rules could not be read. |

The rule **Allow in firewall** adds covers **all Windows Firewall profiles**, remote address **LocalSubnet**
(same network only), **TCP 48123** (or the port you set) and the current ACC executable.

Until the allow rule is confirmed, the upload server is not opened at all. That is also why the standard Windows
firewall prompt (which leaves a permanent block rule if you cancel it) never appears. A refusal is not remembered,
so you can always allow it later.

### The administrator prompt (UAC) {#uac}

**Allow in firewall** shows the Windows **administrator prompt (UAC)** **once**.

- The prompt appears on the secure desktop and may be hidden behind the ACC window. While it is open the card asks you to look for it.
- The helper that asks for the permission, **acc-elevate.exe**, is not signed yet, so it may be shown as an
  **unknown publisher**. Check that it is the file in the ACC install folder, then press **Yes**.
- On a standard user account Windows asks for an administrator password. If you do not know it, ask head-office IT.
- The same prompt also reads the store Wi-Fi password to make the [Wi-Fi QR](#wifi-qr).

If the prompt does not complete:

- **Cancelled**: nothing is allowed. The cancellation is not remembered, so just press **Allow in firewall** again.
- **Blocked by policy**: this PC does not allow administrator prompts at all. **Copy instructions for IT** copies a
  command to run in an administrator PowerShell; pass it to your IT staff.
- **acc-elevate.exe missing**: the installation is damaged. Reinstall from **Setup › App › Updates**.
  → [Updates](manual:app-settings#업데이트)

### The upload QR and the session {#업로드-qr}

When the firewall is allowed or turned off, the upload server opens by itself when you open the tab and the
**Upload QR** appears. Scan it with the phone's camera, or type the **Address** below it into the phone's browser.

- A session lasts **10 minutes**. The **Time left** and the expiry time are shown; working on the phone does not extend it.
- Only **one phone** can join a session. The first phone to connect owns it; any other phone is told that another
  device is already using the session.
- **Refresh** issues a new address and starts a new 10-minute session. Scan the new QR on the phone.
- **Stop upload** closes the server at once. After the time runs out or you stop it, press **Make a new QR**.
- If this PC has more than one network adapter, choose the address on the phone's network under **PC address**.
  While photos are arriving from the phone, **Refresh**, **Stop upload** and **PC address** cannot be changed.

The pill in the top-right corner of the card follows the session: **QR active · waiting for phone**, **Phone connected**,
**Editing · 3 photo(s)**, **Composing…**, **Applied · session still open**, **Session expired** and so on.

The upload server keeps running inside ACC, so **moving to another screen does not end the session**. Back on the
**Wallpaper** tab you see the same QR and time left, and the toast for a phone upload appears on whatever screen you are on.
If time is left after applying, you can edit again and re-apply in the same session.

### The store Wi-Fi QR {#wifi-qr}

The **Wi‑Fi QR** connects the phone to the store Wi-Fi in one scan. Connect the phone with it first, then scan the upload QR.

> [!WARNING]
> **Staff only · do not show to customers.** This QR contains the Wi-Fi password.
> Where customers can see the screen, cover the QR with **Hide** and press **Show** only when you need it.

The **Wi‑Fi password** row shows where the password came from.

| Shown | Meaning |
|---|---|
| **Saved** | The password read with administrator rights (or typed in) is kept in Windows **Credential Manager**. Windows' own Wi-Fi profile is not changed. |
| **This session only** | The password is used this time and not saved. |
| **Available** | Read from Windows without administrator rights. |
| **May have changed** | The password seems to have changed. If the phone does not connect, press **Read again (administrator)**. |
| **Rights needed** | Reading the password needs administrator rights. Press **Read Wi‑Fi password (administrator)** or enter it manually. |
| **Enter manually** | The Wi-Fi details cannot be read, for example on a wired connection. |
| **No QR possible** | A company (802.1X) network cannot be joined by QR. Connect the phone by hand. |

- The password is masked as **●●●●●●●●**. **Show** reveals it and it is covered again after 15 seconds; **Hide** covers it at once.
- **Clear saved password** removes the password ACC saved.
- Turning on **Do not save password** clears the saved password; from then on the Wi-Fi QR reads it again with administrator rights (UAC) every time.
- If the password cannot be read, fill in **Wi‑Fi name (SSID)**, **Password** (8 to 63 characters, empty for a network
  without one) and, if needed, **Hidden network** under **Enter manually**, then press **Make QR**.

### Building a collage on the phone {#콜라주}

The page the upload QR opens follows the phone's language (Korean, English or Chinese).

1. Press **Choose photos (up to 6)** and pick 1–6 photos. Several can be picked at once from the gallery.
2. The layout follows the number of photos. Photos sit edge to edge (0 px gap, no margin) and fill the monitor.

   | Photos | 1 | 2 | 3 | 4 | 5 | 6 |
   |---|---|---|---|---|---|---|
   | Layout | 1×1 | 2×1 | 3×1 | 2×2 | 3+2 (3 on top, 2 below) | 3×2 |

3. Tap a cell to **crop** it. Drag to move the photo and pinch or use the zoom buttons to zoom from 1.0× (fills the cell)
   up to 4.0×. The cell's aspect ratio is fixed, and the crop always stays inside the photo so no empty strip appears.
   A note warns when zooming in that far may lower the quality.
4. Press **Reorder**, then tap two cells one after the other to swap them.
5. Press **Apply as wallpaper**. The photos are sent to the PC one by one; once all have arrived the PC composes them at
   the primary monitor's size and applies the result straight away. Keep the phone screen open while it sends.

The PC then shows **Applied the phone collage as the wallpaper. Photos: N.** with an **Undo** button.
**Undo is only available from that toast on the PC.** The phone cannot undo.

- **Edit again** on the phone goes back to editing with the uploaded photos and crops kept.
- If the connection drops while sending, the photos already received stay on the PC, so reopening the page continues the upload.
- If a HEIC photo will not open in the phone's browser, save it as JPEG in the gallery and pick it again.
- When the session time runs out the phone says the session has ended. Press **Make a new QR** on the PC.

### When the phone does not connect {#연결-안-됨}

Open **Phone not connecting?** on the card for this checklist:

1. Check that the phone is on the same store Wi-Fi as the PC.
2. Turn off mobile data and try again.
3. Guest Wi-Fi may block devices from talking to each other. Use the staff Wi-Fi.
4. Type the **Address** into the phone's browser instead of scanning.
5. Check the [firewall status](#방화벽) again.
6. If it still fails, contact your IT staff.

### Advanced: port and network {#고급}

**Advanced** shows the upload server's **Port** and this PC's **Network adapters**.

- The default port is **48123**. If another program already uses it, enter another number between 1024 and 65535
  and press **Apply**. Changing the port turns the firewall rule into an **Outdated rule**, so allow it again.
- The port cannot be changed while photos are arriving from the phone.
- After plugging in an adapter or switching Wi-Fi, press **Detect again**.
