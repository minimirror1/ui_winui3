---
id: lan-web
title: LAN web control
section: setup
order: 60
screens: [setup/lan-web]
since: 1.1.20
summary: Control and manage devices from a phone browser on the same store Wi-Fi. Covers turning it on, the access QR, passwords, sessions and the audit log.
keywords: [LAN web control, phone control#휴대폰-기능, phone screen#휴대폰-화면, PING success rate#휴대폰-화면, web control, LAN, PC number#pc-번호, duplicate check#pc-번호, port#포트, 8080#포트, 48120#포트, custom port#포트, firewall#방화벽, LocalSubnet#방화벽, access QR#접속, acc-01.local#mdns, mDNS#mdns, staff password#비밀번호, admin password#비밀번호, PIN#비밀번호, login lockout#로그인-잠금, sessions#세션, log out all#세션, admin web#관리자-화면, choose PC#pc-전환, audit log#감사-로그]
---

# LAN web control

When **Setup › LAN web control** is on, this PC opens a small web server inside the store network. A phone on
the same store Wi-Fi needs no app: it opens the page in its browser, logs in with a password you set, and
controls the devices.

> [!WARNING]
> The page is served over unencrypted HTTP. Use it on the staff network, not on the guest Wi-Fi.

To set it up for the first time:

1. Choose the [PC number](#pc-번호).
2. Set the staff and admin [passwords](#비밀번호).
3. [Allow it in the firewall](#방화벽).
4. [Turn LAN web control on](#켜기).
5. Scan the [access QR](#접속) with a phone.

## Turning it on and off {#켜기}

Turn on the **Enable local web control** switch. Once on, the server starts every time ACC2 launches. It runs
inside ACC2, so phones cannot connect after ACC2 quits. Turning the switch off ends every phone session.

> [!NOTE]
> Changing the switch, **PC number**, **Custom port** or **PC address**, or a change of the PC's network
> address, restarts the server. Every connected phone has to log in again.

## Status {#상태}

The current status is shown at the top right of the **LAN web control server** card.

| Shown | Meaning |
|---|---|
| **Running · port 80** | Phones can connect. The number is the port actually open. |
| **Off** | The switch is off. |
| **Checking**, **Starting**, **Stopping** | Work in progress. |
| **Firewall rule needed** | [Allow it in the firewall](#방화벽). |
| **Failed to start** | Other programs use every port, or there is no network address to use. |
| **Not supported on this PC** | The server cannot run here, for example outside Windows. |

## PC number {#pc-번호}

**PC number** is 01 to 99, and each PC in the store needs a different one. It becomes the number in the
`acc-01.local` address phones use. It starts at 01, and choosing from the list saves it at once.

**Check for duplicates** compares it with other PCs found on the same network. Other PCs can only be found
while the server is **Running**. When two PCs have the same number, ACC2 gives one of them priority by an
internal ID set per installation. The PC that has to give way shows the other PC's IP address and the next
number; press **Change to …** and confirm. Choosing that number on this PC is not saved and shows an error.

> [!WARNING]
> The PC that has priority shows **Available.** even when the numbers clash. Check yourself that every PC in the
> store has a different number.

## Ports {#포트}

The server takes the first free port in the order **80**, **8080**, **48120**. When it uses a port other than
80, the address ends with the port, such as `:8080`.

**Custom port** is a spare port, tried last, when all three above are taken. Enter a whole number from 1024 to
65535 and press **Apply**. 8080, 48120 and 48123 (the wallpaper QR upload) cannot be used. Clear the field and
press **Apply** to remove the custom port. Typing without pressing **Apply** saves nothing.

After adding a custom port you have to allow the firewall rule again.

## Allowing the firewall {#방화벽}

**Allow in firewall** opens the Windows administrator prompt (UAC). The rule it adds allows only TCP
connections from the same network (**LocalSubnet**), on ports 80, 8080, 48120 and the custom port. It is
separate from the firewall rule of the wallpaper QR upload.

The card shows one of **Allowed**, **No allow rule**, **Outdated rule**, **Block rule present**,
**Firewall off** or **Could not read the firewall status.** The server starts only when it is **Allowed** or
the firewall is off.

**Could not read the firewall status.** does not mean the firewall is off, and the server does not start in
this state. Press **Check again** on the **Access address · QR** card to read it again. If it still cannot be
read, press **Allow in firewall**. If it now reads **Allowed** but the status is still **Firewall rule
needed**, turn **Enable local web control** off and on.

> [!NOTE]
> If **Enable local web control** is on, the server starts as soon as you allow it. You do not need to turn the
> switch off and on.

## Connecting from a phone {#접속}

The **Access address · QR** card shows where phones connect. Check that the status is **Running** first.

- **PC address**: the network phones use. Choose **Default route**, **All LAN adapters** or one adapter.
- **Primary address**: an address such as `http://acc-01.local`, with its QR.
- **IP address (older Android)**: this PC's IP address and QR, shown while the server is running.
- **Copy address**, **Open in this PC’s browser**, **Check again** (re-reads status, sessions, lockouts and log)

One QR serves staff and admin; the role is chosen on the phone's first screen. A role without a password
cannot be chosen. The phone page supports Korean, English and Chinese.

### The acc-NN.local address {#mdns}

The `.local` address is announced with mDNS. The **mDNS responder** row shows this PC's address, adapter and
the number of other PCs found. Some Android devices cannot open `.local` addresses; use the **IP address** QR
then. The IP address can change depending on the router settings.

## Passwords {#비밀번호}

In the **Passwords · session length** card, **Set** (or **Change**) the **Staff password** and the
**Admin password**. Passwords are set on the PC only and stored separately on each PC.

| Kind | Rule |
|---|---|
| **Numeric PIN** | 4 to 8 digits. At least 6 is recommended for admin. |
| **Text password** | 8 to 64 characters, with no space at the start or end. |

The staff and admin passwords must differ. Only an Argon2id hash is stored, so a password cannot be read back;
set a new one if it is forgotten. Changing a password ends every session of that role and clears its lockouts.

## Login lockouts {#로그인-잠금}

Five wrong answers in a row from one phone for one role lock it for 5 minutes. Each further lockout takes 10,
20, 40 and then at most 60 minutes. Lockouts survive an ACC2 restart. A successful login, or 24 hours without
an attempt, starts the count over. More than 20 wrong answers within a minute across all phones refuses every
login for that role for 60 seconds.

Locked phones are listed under **Login lockouts** with IP address, role and time left; **Clear lockout**
releases one at once.

## Sessions {#세션}

A login lasts **12 hours** for staff and **30 minutes** for admin, and using it does not extend it. An admin
phone is warned 2 minutes before the end. Restarting ACC2 logs every phone out.

The **Active sessions** card shows role, phone label (the end of its IP address, such as `···17`) and time
left. **End** ends that phone only, **Log out all** ends all of them. Press **Check again** on the
**Access address · QR** card to re-read the list. Up to 16 phones can be connected live at the same time.

## What phones can do {#휴대폰-기능}

A phone's command goes through this PC to the USB receiver, so the PC must be connected to the receiver to
control devices. Firmware support is the same as for the PC screens. Device control and admin actions from a phone
also raise a notification on the PC.

### Screen layout {#휴대폰-화면}

After login a one-line header stays at the top of the screen, also while you scroll down.

- Left: the PC name (tap it to [choose a PC](#pc-전환)), the connection state (**Live** / **Disconnected**), and
  your role with the remaining session time
- Right: the red **Stop all** button. It is unavailable while the phone has lost the PC or the PC is not connected
  to the USB receiver, and the reason appears under the header.

A device card shows a status color strip and status badge, the playback times, power, and the cumulative PING
success rate such as **PING 98.5%**. Once the run of unanswered PINGs reaches the
[disconnect number](manual:advanced-settings#주기-ping), a **3 missed** badge appears too. The admin's quick control
list and device detail show the same figures. The statistics can be reset only on the PC, under
[PING statistics](manual:device-inspect#ping-통계).

### Staff {#직원-화면}

- See the device status summary and each device's playback.
- **Stop all**: press the button at the top and confirm to stop every device's motion. It does not switch
  power off.
- Play, pause and stop: turn on **Unlock playback controls** first. It locks again after 60 seconds without use.
- **Motion files**: view the list only.

### Admin {#관리자-화면}

Use the **Dashboard**, **Schedule**, **Files**, **Wallpaper** and **Settings** tabs at the bottom.

| Tab | What you can do |
|---|---|
| **Dashboard** | Quick device control (same unlock as staff), find devices, and in device detail playback, repeat, seek and inspection |
| **Schedule** | Weekly hours **Save to server**, **Compare with devices**, **Send to devices**; add, edit and delete date exceptions |
| **Files** | Edit and save device files, send motion files (up to 2 MB, one device at a time) |
| **Wallpaper** | [Change the PC wallpaper](#웹-바탕화면) |
| **Settings** | End sessions, store/server **Connection test**, USB receiver **Reconnect** and **Disconnect**, audit log |

- When you send a motion file and the device still holds part of an earlier transfer, the page shows how much
  (bytes and %) and lets you choose **Resume**, **Start over** or **Cancel**. Nothing is sent to the device
  before you choose. → [Resuming](manual:device-files#이어받기)
- Device detail is split into three tabs: **Playback**, **Power** and **Inspect**.
- On the **Power** view of device detail, turn on **Unlock relay**, then within 15 seconds press and hold
  **Power on** or **Power off** for 1.5 seconds. → [The PC Power tab](manual:device-power#안전-잠금)
- Saving a schedule needs a store selected on the PC. When sending to devices with an active date exception you
  choose how to apply it. → [Sending to devices](manual:operating-hours#장치에-보내기),
  [date exceptions](manual:date-override)
- API key, COM port choice, updates, run at Windows startup and LAN web control settings can only be changed
  on the PC.

### Wallpaper in the admin web {#웹-바탕화면}

The **Wallpaper** tab of the admin web can change this PC's wallpaper too. Choose 1 to 6 photos, order them
and press **Apply to the PC wallpaper**. Photos are cropped around their centre. You can also change the fit
and restore the previous wallpaper. JPEG, PNG and WebP photos can be used.

The 10-minute QR upload in **Setup › Wallpaper** keeps working separately. To let someone upload photos without
logging in, use [uploading photos from a phone](manual:wallpaper#휴대폰-업로드).

## Switching to another PC {#pc-전환}

On a logged-in phone, tap the PC name on the screen to open **Choose PC**. Pick a PC found on the same network,
or enter an address and press **Open by IP address**. Log in again with that PC's password. An offline PC
cannot be chosen.

## Audit log {#감사-로그}

Successful and failed logins, lockouts, commands from phones, and server starts and stops are recorded. The PC
card and the admin web show the latest 50. Entries are kept for 30 days and never contain passwords.

## When a phone cannot connect {#연결-안-됨}

1. Check that the status is **Running**.
2. Check that the phone is on the same store Wi-Fi as the PC, and turn mobile data off.
3. Guest Wi-Fi may block traffic between devices. Use the staff Wi-Fi.
4. If the `.local` address does not open, use the **IP address** QR.
5. Check that **PC address** is on the same network as the phone.
6. Check the [firewall status](#방화벽) again.
