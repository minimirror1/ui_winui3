---
id: faq
title: Troubleshooting FAQ
section: troubleshoot
order: 40
summary: Causes and fixes for no response, port open failures, the server going offline, clock sync failures and save blocked.
keywords: [troubleshooting, error, no response#응답-없음, port open failed#포트-열기-실패, port in use#포트-열기-실패, access denied#포트-열기-실패, server offline#서버-연결-실패, 401#서버-연결-실패, 403#서버-연결-실패, clock sync failed#시간-동기화-실패, save blocked#저장-차단됨, disconnected#연결이-갑자기-끊김, unlock#카드-조작-잠김, play button disabled#카드-조작-잠김]
---

# Troubleshooting FAQ

What to check, symptom by symptom. Whichever item you follow, finish by checking the state on
[Diagnostics › Connection status](manual:diagnostics-status).
To look up an error message you see on screen, use [Troubleshooting](manual:troubleshooting).

## A device shows "No response" {#응답-없음}

1. Look at the connection chip in the title bar. If it says **Disconnected**, connect first.
   → [Serial connection settings](manual:serial-connection#연결-패널)
   Over a direct cable, **COM3 no board** on the chip means the cable is open but the board does not
   answer. Check the board's power, the wiring and the **Baud rate**. → [Direct cable](manual:serial-connection#유선-직결)
2. Check that the device has power. If the badge on its **Overview** card says **Power OFF**,
   start with the power.
3. Run **Scan devices** again from **Overview**.
4. If, after the scan finishes, you see a dashed card and the yellow notice (**N saved device(s) not found (ID …)**), try
   **Rescan now**.
   → [Overview dashboard](manual:dashboard#누락-장치)
5. If **IDs outside the scan range: …** appeared with it, widen the **Scan range** on
   **Setup › Connection**, or press **Range from saved list** in the scan dialog.
6. If it still does not answer, use the [Serial monitor](manual:serial-monitor) to see whether
   requests sent to that ID get a reply, then copy the log and pass it on.

> [!TIP]
> If several devices show **No response** at once, the connection (cable, port, wireless
> conditions) is the more likely cause than the devices. If only one does, the problem is with that device.

## Opening the port fails {#포트-열기-실패}

This is when you press **Connect** and an error appears in red at the bottom of the
**Connection status** panel (or next to the title bar). That text is shown exactly
as Windows reported it. The most common ones mean the port is already held by another program
("in use", "access denied", `Device or resource busy` and similar).

1. Close every other program using the same COM port
   (another terminal program, a device configuration tool, another copy of this program, and so on).
2. Check that this program is not running twice.
3. Press ↻ (**Refresh ports**) in the **Connection status** panel and look at the port list again.
4. If the port is not in the list at all, re-plug the USB cable and check that the port shows up
   in the Windows Device Manager.
5. The port may have been assigned a different number. Try another port from the list.
6. If the port is right but the data looks wrong, the **Baud rate** may differ from the device.
   It is usually `115200`.

> [!NOTE]
> With **Virtual mode** on, no real port is opened. If you need to be attached to real devices
> but there is no traffic at all, check that **Virtual mode** is off.
> → [Virtual mode](manual:serial-connection#가상-모드)

## The connection suddenly drops {#연결이-갑자기-끊김}

If a **Device connection lost** notification appears and the connection chip in the title bar changes to
**Disconnected**, the program found the other end of the port gone while checking the state.

1. Check the USB cable and the power.
2. Press **Connect** again in the **Connection status** panel.
3. If it keeps happening, turn on the **Raw data (COM)** tab of the
   [Serial monitor](manual:serial-monitor), reproduce it and pass the log on.

## The server connection fails {#서버-연결-실패}

This is when the server chip in the title bar reads **Offline**, or the server features are not
working.

1. Press the server chip. You are taken to **Diagnostics › Connection status** and the
   connection test runs automatically.
2. Find the first step that came back **Fail**. Follow the **What to do** text on that row exactly.
3. Once it is fixed, press **Test connection** again and check that you get
   **Server connection OK**.

Common causes, step by step.

| Failed step | Common cause | What to do |
|-------------|--------------|------------|
| **URL check** | The **Server address (Base URL)** format is wrong | Enter the full address starting with `https://` |
| **DNS lookup** | The internet is down or the address is misspelled | Check the network and the address. On a corporate network, check DNS/VPN too |
| **TCP connect** | A firewall is blocking it, or the server is down | Check the port, whether the server is running, and the firewall |
| **TLS handshake** | Expired certificate, or a proxy intercepting | Check the server certificate and the proxy settings |
| **API key authentication** | `HTTP 401` — the key was rejected | **Edit registration** on the status card → **API key** step → **Replace with a new key** |
| **API key authentication** | `HTTP 403` — no permission | Ask the server administrator for permission for the key |
| **Store lookup** | `HTTP 404` — the configured store ID is not on the server | Re-pick the store with **Edit registration** on the status card |
| **Store lookup** | The PC ID is not in the store's PC list | Re-pick the PC with **Edit registration** on the status card |
| **Sync status** | Server sync is off | Turn on the **Server sync** switch on the status card (saved immediately) |
| **Sync status** | The background services are not running | You chose **Start without API key** at startup and have not added a key yet. Add it with **Add key** on the status card; if it still shows, restart the program |
| **Sync status** | There is no device–object mapping | Link the devices with **Fix device links** on the **Object mapping** card |

→ For the settings screen, see
[Store and server connection settings](manual:server-setup).

> [!TIP]
> If you cannot work out the cause, pass what **Copy diagnostic log** gave you to the server
> administrator as-is. → [Diagnostic log](manual:diagnostics-status#진단-로그)

## Time synchronization fails {#시간-동기화-실패}

If the dot on the clock chip in the title bar is yellow and it reads **Using PC clock**, internet
time could not be fetched.

1. Press the clock chip to go to the **Time sync status** card.
2. If you see **Couldn't reach the time server — using the PC clock**, check the internet
   connection. Hover over the sentence to see the original error.
3. Press **Sync now**.
4. If it still fails, a firewall may be blocking the time server traffic. Ask whoever looks after
   the network.

> [!NOTE]
> The program keeps working off the PC clock even when it cannot get internet time. But if the PC
> clock is wrong, that error is passed straight to the devices. The **Clock skew** step of the
> connection test flags the same problem as a **Warning**.

## Save blocked {#저장-차단됨}

This is when **Save to device** is disabled, with a yellow warning, under
the **Files** tab (**Device files**) in device detail.

It means the contents were truncated while being read, or the read failed outright.
Saving in that state would wipe the tail of the original file on the device, so the program blocks it.

1. Press **Refresh** to the right of the **Device files** heading to re-read the file.
2. Only edit and save once you have confirmed the warning is gone.
3. If it keeps getting truncated, either the wireless conditions are poor or the device firmware
   is out of date.
   → [Save blocked](manual:device-files#저장-차단됨)

## Motion files cannot be transferred {#모션-파일-전송-불가}

This is when **Receive** or **Send** fails on the **Motion files** tab in device detail. Seeing the list while
only the transfer fails is the expected state today.

**Receive** and **Send** only work if the board firmware supports the dedicated chunked-transfer
commands, and those commands are not in the real board firmware yet. Listing uses an older
command and does work on a real device. Ask your installer whether the firmware has been applied.
→ [Motion files tab](manual:device-files#모션-파일)

## The power buttons cannot be pressed {#전원-버튼-비활성}

1. If the lock indicator on the **Power** tab reads **● Safety lock**, you have to **drag** the
   slider all the way first. A click or the keyboard will not open it.
2. The lock closes again by itself 15 seconds after it opens. Unlock it again, then use the buttons.
3. The button for the state you are already in is always disabled. If the power is `ON`,
   **Apply power (ON)** cannot be pressed.
   → [Power tab](manual:device-power#전원-조작)

## The Play/Stop buttons on the Overview cards do nothing {#카드-조작-잠김}

If the buttons are grey and the card shows a padlock icon, the playback controls are locked. `Space`
does nothing for the same reason.

1. Press **Unlock** at the right end of the **Overview** header. The time left appears, such as **Unlock · 60s**.
2. Within that time, press **Play** · **Pause** · **Stop** on the card. Each press resets the time to 60 seconds.
3. The controls lock again when the time runs out or after you visit another screen, so press **Unlock** again.

To stop in a hurry, use **Stop all** in the title bar (or `Esc`), which works whatever the lock says.
→ [Playback control lock](manual:dashboard#조작-잠금)

## An unknown error notification appears {#알-수-없는-오류}

If you get an **An unexpected error occurred** notification or a **Something went wrong** screen,
an error came up that the program could not handle internally.

1. If a **Try again** button is shown, try it.
2. If it repeats, restart the program.
3. Pass on the settings file you get from **Advanced › Open settings file**, along with how to
   reproduce it.
   → [Advanced items](manual:advanced-settings#설정-파일)
