---
id: troubleshooting
title: Troubleshooting
section: troubleshoot
order: 5
summary: Use the error message on screen to find the probable cause, what to check and how to fix it.
keywords: [troubleshooting, error message, error, server connection test error#서버-연결-테스트-오류, connection wizard error#마법사-오류, port in use#시리얼-포트-사용-중, port not found#시리얼-포트-없음, device connection lost#시리얼-연결-끊김, scan failed#검색-실패, missing devices#검색-누락-장치, stop all failed#전체-정지-실패, motion file transfer failed#모션-전송-오류, CRC32#모션-저장-안-됨, resume transfer#모션-이어받기, 2MB#모션-전송-거부, save blocked#파일-저장-실패, relay lock#전원-잠금-거부, MCU reboot#전원-재부팅-미확인, operating hours error#운영시간-오류, update failed#업데이트-오류, signature check#업데이트-서명, version lookup#버전-조회-실패, 0.0.0.0#버전-조회-실패, time server#시간-동기화-실패-오류, HTTP 401#서버-인증, HTTP 403#서버-인증, HTTP 404#서버-http, HTTP 5xx#일반-서버-응답, timeout#일반-시간-초과, unexpected error#일반-알-수-없음]
---

# Troubleshooting

When an error message appears on screen, this is where you use that message to find the cause and
the fix. Each entry starts with the "Message shown" line (the text that actually appears on screen),
followed by the probable cause, the checkpoints and the resolution, in that order. A `…` or `N` in a
message stands for the part that changes from case to case.

To search by symptom (for example "a device shows No response"), see the
[Troubleshooting FAQ](manual:faq). When you cannot find the cause, the details to pass on to whoever
supports you can be taken from the [Diagnostic log](manual:diagnostics-status#진단-로그) and the
[Serial monitor](manual:serial-monitor).

## Quick index {#바로-가기}

- [Server connection test errors by step](#서버-연결-테스트-오류): [URL check step](#서버-url) · [DNS lookup step](#서버-dns) · [TCP connect step](#서버-tcp) · [TLS handshake step](#서버-tls) · [HTTP response step](#서버-http) · [Latency step](#서버-지연) · [API key authentication step](#서버-인증) · [Store lookup step](#서버-스토어) · [Clock skew step](#서버-시각) · [Sync status step](#서버-동기화) · [Test timed out or cancelled](#서버-테스트-중단)
- [Connection wizard errors](#마법사-오류): [The same name already exists on the server](#마법사-이름-중복) · [The server did not accept the input](#마법사-입력값-거부) · [The key could not be saved on this PC](#마법사-키-저장-실패) · [This PC is not connected to the internet](#마법사-오프라인) · [An unknown problem occurred](#마법사-알-수-없음)
- [Serial connection errors](#시리얼-오류): [Another program is using the port](#시리얼-포트-사용-중) · [The port cannot be found](#시리얼-포트-없음) · [The port could not be opened or timed out](#시리얼-포트-열기-실패) · [Connection lost or not connected](#시리얼-연결-끊김)
- [Device scan errors](#검색-오류): [No response from an ID](#검색-응답-없음) · [Scan failed](#검색-실패) · [Saved devices not found by the scan](#검색-누락-장치)
- [Stop all partly failed](#전체-정지-실패)
- [Motion file transfer errors](#모션-전송-오류): [Could not confirm whether the file was stored](#모션-저장-미확인) · [Transfer failed — not stored](#모션-저장-안-됨) · [Transfer stopped — can be resumed](#모션-이어받기) · [Transfer rejected — blocked before sending](#모션-전송-거부) · [The device answered with an error](#모션-장치-오류) · [Receive failed](#모션-수신-실패) · [Loading the list failed](#모션-목록-실패)
- [Device files errors](#장치-파일-오류): [The file list or contents could not be loaded](#파일-불러오기-실패) · [Save failed or save blocked](#파일-저장-실패) · [Verification failed](#파일-검증-실패)
- [Power relay errors](#전원-오류): [The relay is not unlocked](#전원-잠금-거부) · [The power could not be switched on or off](#전원-실패) · [The error could not be cleared](#전원-에러-클리어-실패) · [Device not confirmed after a reboot](#전원-재부팅-미확인) · [MCU reboot not accepted](#전원-재부팅-미지원)
- [Operating hours errors](#운영시간-오류): [Operating hours could not be loaded from the server](#운영시간-서버-로드) · [Invalid time values](#운영시간-잘못된-시간) · [Device not responding or device error](#운영시간-장치-오류) · [Mismatch or batch send/compare failed](#운영시간-불일치)
- [Update errors](#업데이트-오류): [Could not connect to the update server](#업데이트-연결) · [Update manifest or signature errors](#업데이트-서명) · [Download or install failed](#업데이트-설치) · [Updates not set up](#업데이트-설정)
- [Version lookup failed](#버전-조회-실패)
- [Time synchronization failed](#시간-동기화-실패-오류)
- [General error notifications](#일반-오류): [A setting is missing](#일반-설정-안-됨) · [Server response errors](#일반-서버-응답) · [Timeouts](#일반-시간-초과) · [Device response errors](#일반-장치-응답) · [Save failed](#일반-저장-실패) · [API key store error](#일반-api-키-저장소) · [The same task is already running](#일반-작업-중) · [Input errors](#일반-입력값) · [Unknown errors](#일반-알-수-없음)

## Server connection test errors by step {#서버-연결-테스트-오류}

**Test connection** on **Diagnostics › Connection status** checks ten steps in order from the top.
You only need to look at the first step that shows **Fail** (or **Warning**). The steps below it are
mostly **Skipped because an earlier step failed**. The entries below are named after the steps, and
the **Cause** sentence on a step row is listed under that entry's "Message shown".
→ [Server connection test](manual:diagnostics-status#서버-연결-테스트)

The connection wizard (**Connect to the store server** · **Edit registration** on
**Setup › Store & server**) runs the same test and shows the result in an error box. To see which
entry an error box title corresponds to, see [Connection wizard errors](#마법사-오류).

## URL check step {#서버-url}

Messages shown:

- **The base URL is not a valid absolute URL**
- **The address uses unencrypted http://** (Warning)
- **The HTTP client could not be created**

### Probable cause {#서버-url-원인}

- The **Server address (Base URL)** cannot be read as an address. `https://` is missing, the host name is empty, or
  there are spaces or typos in it.
- The address starts with `http://`. The test carries on, but the connection is not encrypted, so it
  is marked **Warning**.
- **The HTTP client could not be created** is not an address problem: the program could not get its
  communication ready internally.

### Checkpoints {#서버-url-점검}

- Check that the address on the **Target: …** line under the test result is the one you meant.
- Check that there are no spaces before or after the address and that it starts with `https://`.
- Check that you have not added a path such as `/v1/service` yourself. The program adds it automatically.

### Resolution {#서버-url-해결}

1. Under [Connection info](manual:server-setup#서버-접속-정보) on **Setup › Store & server**, press
   **Edit connection info** and enter the full address starting with `https://`.
   Inside the connection wizard you can also press **Back to the default server**.
2. Only leave an `http://` address in place for a test server. Live servers use `https://`.
3. If **The HTTP client could not be created** appears, restart the program and test again.

## DNS lookup step {#서버-dns}

Message shown: **The host name could not be resolved**

### Probable cause {#서버-dns-원인}

- The PC is not connected to the internet.
- The host name in the address is misspelled.
- The DNS or VPN on the corporate or store network does not resolve that name.
- This step must finish within 3 seconds. If there is no answer in that time, the same message appears.

### Checkpoints {#서버-dns-점검}

- Check whether other websites open in a web browser on the same PC.
- Check the host name on the **Target: …** line letter by letter.
- If the network requires a VPN, check that the VPN is connected.

### Resolution {#서버-dns-해결}

1. Check the network cable or Wi-Fi and press **Test connection** again.
2. If the address is misspelled, correct it under [Connection info](manual:server-setup#서버-접속-정보).
3. If nothing changes, ask whoever looks after the network whether the server host name can be looked up in DNS.

## TCP connect step {#서버-tcp}

Messages shown:

- **The server refused the connection (port closed)**
- **Timed out while connecting to the server**
- **A TCP connection to the server could not be opened**

### Probable cause {#서버-tcp-원인}

- Connection refused — no server is listening on that port at that address. The port number is wrong
  or the server is down.
- Timed out — the connection did not open within 3 seconds. This usually happens when a firewall or
  the network path silently blocks the connection.
- TCP connection could not be opened — a network error other than the two above (no network, and so on).

### Checkpoints {#서버-tcp-점검}

- If you typed a port into the address yourself (`:8080` and so on), check that the number is right.
- Compare with another PC or a phone hotspot. If it works on another network, it is this network's firewall.
- Ask the server administrator whether the server is running right now.

### Resolution {#서버-tcp-해결}

1. If the port number is wrong, correct it under [Connection info](manual:server-setup#서버-접속-정보).
2. If it keeps timing out, ask whoever looks after the network to allow connections from this PC to
   the server address.
3. If the server is down, tell the server administrator and test again once it is back.

## TLS handshake step {#서버-tls}

Messages shown:

- **The TLS handshake failed (certificate or protocol error)**
- **Could not determine whether the TLS connection succeeded because no response was received**

### Probable cause {#서버-tls-원인}

- The server certificate has expired, or the name on the certificate differs from the host name in the address.
- A company security program or proxy intercepts the encrypted connection along the way.
- If the PC date and time are far off, even a valid certificate can look invalid.
- **Could not determine…** is not a TLS failure itself: it means no response arrived in the next
  **HTTP response** step, so the result could not be judged. The cause is on the **HTTP response** row.

### Checkpoints {#서버-tls-점검}

- Check that the title bar clock and the Windows clock match today's date and time.
- Check whether a certificate warning appears when you open the same address in a web browser.
- Check whether the network uses a security program (antivirus with SSL inspection, a corporate proxy).

### Resolution {#서버-tls-해결}

1. If the PC date and time are wrong, set the Windows clock and test again.
2. If only **Could not determine…** appeared, follow the [HTTP response step](#서버-http).
3. If the certificate warning also shows in the browser, pass what **Copy diagnostic log** gave you to
   the server administrator; if it happens only on this PC, pass it to whoever looks after the network.

## HTTP response step {#서버-http}

Messages shown:

- **The server did not respond within the time limit**
- **No HTTP response was received**
- **The server redirected to another address** (Warning)
- **The API path was not found (HTTP 404)**
- **Server error (HTTP 5xx)**
- **Unexpected HTTP status code**

### Probable cause {#서버-http-원인}

- Time limit exceeded — the connection opened but no response came within 5 seconds. The server is busy or the network is slow.
- No response received — the other end did not answer in HTTP. The address may point somewhere that is not the API server.
- Redirect — the server answered with a different address to go to (for example `http` → `https`). The program does not follow it.
- HTTP 404 — an unnecessary path was added after the address, or a required one is missing, so the API was not found.
- HTTP 5xx — a problem inside the server. It is not a problem with this PC.
- Unexpected status code — a response code not listed above (for example `HTTP 400`, `429`).

### Checkpoints {#서버-http-점검}

- Look at the elapsed time to the right of that row and the status code in the **Copy diagnostic log** output.
- For a redirect, the diagnostic log also records the address it redirected to.
- Check that the **Server address (Base URL)** does not end with a path such as `/v1/service`.

### Resolution {#서버-http-해결}

1. For a timeout or 5xx, test again after a while. If it continues, pass the diagnostic log to the server administrator.
2. For a redirect, enter the redirect address directly in **Server address (Base URL)** under
   [Connection info](manual:server-setup#서버-접속-정보).
3. For 404 or no response, remove the path at the end of the address and check that it is the API address the server administrator gave you.
4. For an unexpected status code, send what **Copy diagnostic log** gave you to the server administrator as-is.

## Latency step {#서버-지연}

Message shown: **The response is slow (over 1 second)** (Warning)

### Probable cause {#서버-지연-원인}

- The request in the **HTTP response** step took more than 1 second for the round trip. The connection works, so it is a **Warning**.
- The store network is congested, the server is far away, or the server is busy.

### Checkpoints {#서버-지연-점검}

- Look at the `tcp … ms · http … ms` values in the diagnostic log. If `tcp` is already large, the
  network path is the more likely cause; if only `http` is large, the server is.
- Check that **Sync interval (seconds)** under **Local PC settings** is not very short. With slow
  responses and a short interval, requests can overlap.

### Resolution {#서버-지연-해결}

1. Test again at another time of day to see whether it is temporary.
2. If it stays slow, consider raising **Sync interval (seconds)** in
   [Local PC settings](manual:server-setup#로컬-pc-설정) and ask whoever looks after the network about the line.

## API key authentication step {#서버-인증}

Messages shown:

- **The API key was rejected (HTTP 401)**
- **This API key has no permission (HTTP 403)**
- **No API key is set** (Skipped)

### Probable cause {#서버-인증-원인}

- HTTP 401 — the server did not accept the key. The key was cut off, has expired, or belongs to another server.
- HTTP 403 — the key is right but has no permission for this, or the server does not allow connections from this PC.
- No key — no API key is saved on this PC. This happens if you chose **Start without API key** at
  startup. Authentication is then skipped and only whether the server can be reached is checked, so
  the overall result reads **Connected with warnings**.
- A 401 or 403 in the **Store lookup** step has the same cause.

### Checkpoints {#서버-인증-점검}

- Check whether the **X-API-Key: …** line under the test result reads **set (masked)** or **not set**.
- Check that **API key** on the registration status card on **Setup › Store & server** reads **Saved**.
- Check that the server the key came from is the same as the current **Server** address.

### Resolution {#서버-인증-해결}

1. If there is no key, add one with **Add key** on the registration status card. → [API key](manual:server-setup#api-키)
2. For 401, use **Edit registration** on the registration status card → API key step → **Replace with a new key**
   and paste the key again. Copy all of it so nothing is cut off at either end. Inside the connection
   wizard, press **Enter the key again**.
3. For 403, ask the server administrator to check the key's permissions and, on a corporate or store
   network, whether connections from this PC are allowed. Sending what the wizard's
   **Copy details for support** gave you speeds this up.

## Store lookup step {#서버-스토어}

Messages shown:

- **The configured Store ID was not found on the server (HTTP 404)**
- **The configured PC ID is not in the store's PC list** (Warning)
- **N mapped object(s) are not in the server store** (Warning)
- **No Store ID is configured** (Skipped)
- **The server response could not be parsed**

### Probable cause {#서버-스토어-원인}

- Store ID not found — the store saved on this PC was deleted from the server, or belongs to another server.
- PC ID not in the list — this PC's registration has dropped out of the store's PC list on the server.
- Mapped objects missing — some of the objects linked to devices have disappeared from the store on the server.
- No store ID — no store has been picked yet (the connection wizard was not finished).
- Response could not be parsed — the server sent something other than store information. A proxy or
  a login page may have answered instead.
- If this step shows `HTTP 401`·`403`, the cause is the same as in [API key authentication](#서버-인증);
  if it shows `5xx`, the same as in [HTTP response](#서버-http).

### Checkpoints {#서버-스토어-점검}

- Look at the **Store** · **This PC** · **Linked devices** rows on the registration status card. If
  **⚠ N not found on the server** is shown, objects have disappeared.
- Use **Compare with server** in [Local PC settings](manual:server-setup#로컬-pc-설정) to see which items differ.

### Resolution {#서버-스토어-해결}

1. If there is no store ID or the store cannot be found, pick the store again with
   **Connect to the store server** (or **Edit registration**). → [Connection wizard](manual:server-setup#등록-마법사)
2. If the PC is not in the list, pick the PC again or register a new one with **Edit registration**.
   → [Picking the PC](manual:server-setup#pc-매칭)
3. If objects have disappeared, link them again with **Fix device links** on the
   [Object mapping](manual:server-setup#오브제-매핑) card.
4. If the response could not be parsed, check that the address is the API address the server administrator gave you, and pass on the diagnostic log.

## Clock skew step {#서버-시각}

Messages shown:

- **The PC clock differs from the server time by N s** (Warning)
- **No Date header in the response, so clock skew could not be computed** (Skipped)

### Probable cause {#서버-시각-원인}

- The PC (Windows) clock is more than 5 seconds off the server time. When internet time sync works,
  the time sent to devices is corrected, but while it is not synced (**Using PC clock**) this error is
  passed straight to the devices.
- No Date header means the server sent no time information, so no comparison was possible. It is not an error.

### Checkpoints {#서버-시각-점검}

- Check whether the clock chip in the title bar reads **Using PC clock**.
- Look at [Time sync status](manual:diagnostics-status#시간-동기화) on **Diagnostics › Connection status**.

### Resolution {#서버-시각-해결}

1. Press **Sync now** on the **Time sync status** card on **Diagnostics › Connection status** to
   correct the time sent to devices. → [Time synchronization failed](#시간-동기화-실패-오류)
2. To clear this step's **Warning**, set the Windows clock itself (**Sync now** does not change the Windows clock).
3. For no Date header, there is nothing to do.

## Sync status step {#서버-동기화}

Messages shown:

- **Server sync is turned off** (Skipped)
- **No API key is set** (Skipped)
- **The backend background services are not running** (Warning)
- **No device-object mappings, so nothing would be uploaded** (Warning)

### Probable cause {#서버-동기화-원인}

This step does not use the network; it only looks at this PC's settings.

- Sync off — the **Server sync** switch is off, so nothing is exchanged with the server periodically.
- No key — there is no API key, so sync cannot start.
- Services not running — you chose **Start without API key** at startup or added the key later, so
  the background work that talks to the server has not started yet.
- No mappings — no device is linked to a server object, so there is no data to upload.

### Checkpoints {#서버-동기화-점검}

- Look at the **Server sync** switch and the **API key** and **Linked devices** rows on the registration status card.

### Resolution {#서버-동기화-해결}

1. If sync is off, turn on the **Server sync** switch on the registration status card (saved immediately).
2. If there is no key, add one with **Add key**.
3. If the services are not running, add the key and then restart the program.
4. If there are no mappings, link the devices with **Fix device links** under [Object mapping](manual:server-setup#오브제-매핑).

## Test timed out or cancelled {#서버-테스트-중단}

Messages shown:

- **The overall test time limit (15 s) was exceeded**
- **Cancelled by the user**
- **Skipped because an earlier step failed**
- **Skipped because a previous step was skipped**

### Probable cause {#서버-테스트-중단-원인}

- The whole test has a 15-second limit. If the earlier steps take long and the time runs out, the
  step running at that moment ends with a timeout and the rest are not checked.
- If you press **Cancel**, the step in progress ends with **Cancelled by the user**. The overall result
  is **Test cancelled**.
- The two **Skipped** messages are not errors; they mean the step was not checked because of an earlier step's result.

### Checkpoints {#서버-테스트-중단-점검}

- Look at the elapsed times of the steps just above the timeout. Whichever step took long is the cause.

### Resolution {#서버-테스트-중단-해결}

1. Follow the entry for the step that took long (for example [DNS lookup](#서버-dns), [TCP connect](#서버-tcp), [HTTP response](#서버-http)).
2. If you cancelled, press **Test connection** again.

## Connection wizard errors {#마법사-오류}

When something goes wrong, the connection wizard shows an error box with a red border. The first line
is the cause and the second line is the fix, followed by buttons and **Details** (the original text the
server sent). Most have the same cause as a connection test step above.

| Error box title | Entry with the same cause |
|-----------------|---------------------------|
| **The API key doesn't match** · **This key doesn't have access** | [API key authentication](#서버-인증) |
| **Can't reach the server** | [DNS lookup](#서버-dns) · [TCP connect](#서버-tcp) |
| **The server is taking too long** | [HTTP response](#서버-http) · [TCP connect](#서버-tcp) |
| **Couldn't set up a secure connection** | [TLS handshake](#서버-tls) |
| **The server address isn't valid** · **This address isn't encrypted (http://)** | [URL check](#서버-url) |
| **Not found on the server** | [Store lookup](#서버-스토어) |
| **The server has a temporary problem** | [Server response errors](#일반-서버-응답) |
| **The server answered unexpectedly** | [HTTP response](#서버-http) |

The errors below appear only in the wizard.

## The same name already exists on the server {#마법사-이름-중복}

### Probable cause {#마법사-이름-중복-원인}

You tried to create a new store, PC or object, but the server already has the same name (or the same
identifier) (server response `409 Conflict`).

### Checkpoints {#마법사-이름-중복-점검}

- Check whether the same store or this PC was registered before.

### Resolution {#마법사-이름-중복-해결}

1. Press **Pick from the list** and pick the existing item.
2. For a PC, keep using the earlier registration or change the name. For an object, link it to the existing object or change the device name.

## The server did not accept the input {#마법사-입력값-거부}

### Probable cause {#마법사-입력값-거부-원인}

The server rejected some of the values sent as not matching the expected format (`400` · `422`).
Often a name is too long, a required value is empty, or a character is not allowed.

### Checkpoints {#마법사-입력값-거부-점검}

- Expand **Details** and read which item the server pointed out.

### Resolution {#마법사-입력값-거부-해결}

1. Press **Go to that step**, correct the input on that step and carry on.
2. If it continues, send what **Copy details for support** gave you to the server administrator.

## The key could not be saved on this PC {#마법사-키-저장-실패}

### Probable cause {#마법사-키-저장-실패-원인}

The server accepted the key, but it could not be written to this PC's secure store (Windows
Credential Manager). This is a temporary store error or a Windows account permission problem.

### Checkpoints {#마법사-키-저장-실패-점검}

- Check whether the same problem also shows up as an [API key store error](#일반-api-키-저장소).

### Resolution {#마법사-키-저장-실패-해결}

1. Press **Try again**.
2. If it repeats, restart the program and start again from the API key step.
3. If it still fails, tell your support contact.

## This PC is not connected to the internet {#마법사-오프라인}

### Probable cause {#마법사-오프라인-원인}

Windows considers this PC offline. In that case the wizard does not send a request to the server and
shows this error straight away.

### Checkpoints {#마법사-오프라인-점검}

- Check that the network icon on the taskbar shows as connected.

### Resolution {#마법사-오프라인-해결}

1. Connect the network cable or Wi-Fi.
2. Press **Try again**.

## An unknown problem occurred {#마법사-알-수-없음}

### Probable cause {#마법사-알-수-없음-원인}

An error that does not fit any of the cases above. The test may have been cancelled, the server may
have sent something unexpected, or the program may not have handled an error internally.

### Checkpoints {#마법사-알-수-없음-점검}

- Read the original text under **Details**. If you see connection-related words, check with the [server connection test](#서버-연결-테스트-오류).

### Resolution {#마법사-알-수-없음-해결}

1. Press **Try again** after a moment.
2. If it continues, send what **Copy details for support** gave you to the server administrator.

## Serial connection errors {#시리얼-오류}

These errors appear in the **Connection status** panel, opened by pressing the connection chip in the
title bar, and on **Setup › Connection**. If connecting fails, the panel shows a
**Couldn't connect to port {port}.** box with the cause, the **Find ports again** · **Connect again**
buttons, and **Details** for the original text.
If the cause is longer than two lines, **Show more** expands it and **Show less** folds it; when a different error appears, it starts folded again.
→ [Connection panel](manual:serial-connection#연결-패널)

## Another program is using the port {#시리얼-포트-사용-중}

Messages shown:

- **Port {port} is in use by another program. …**
- **Can't open port {port}. …**
- In the connection panel, **Another program has this port open, …**
- **Access to the port was denied. …**

### Probable cause {#시리얼-포트-사용-중-원인}

- Another program (another terminal or serial monitor program, a device configuration tool, another
  copy of this program) is holding the same COM port.
- **Can't open** (access denied) usually has the same cause. Rarely, it also appears when the USB receiver driver has got into a bad state.

### Checkpoints {#시리얼-포트-사용-중-점검}

- Check that this program is not open twice on the taskbar.
- Think back to whether you recently started a program that uses the same port.

### Resolution {#시리얼-포트-사용-중-해결}

1. Close every other program using that port.
2. Press **Connect again**.
3. If it still fails, unplug the USB receiver, plug it back in, press **Find ports again** and then connect.
   → [Opening the port fails](manual:faq#포트-열기-실패)

## The port cannot be found {#시리얼-포트-없음}

Messages shown:

- **Port {port} wasn't found. …**
- In the connection panel, **This port isn't on the PC. …**

### Probable cause {#시리얼-포트-없음-원인}

- The USB receiver was unplugged, or the COM number changed when it was plugged back in.
- The previously saved port name does not exist on this PC now.

### Checkpoints {#시리얼-포트-없음-점검}

- Check that the USB receiver is plugged in and its indicator light is on.
- Check that the receiver shows up under **Ports (COM & LPT)** in the Windows Device Manager.

### Resolution {#시리얼-포트-없음-해결}

1. Plug the USB receiver back in.
2. Press **Find ports again** (or ↻ **Refresh ports** in the panel) and pick the new port from the list.
3. Press **Connect**.

## The port could not be opened or timed out {#시리얼-포트-열기-실패}

Messages shown:

- **Couldn't open port {port}. …**
- **Couldn't open the port. …**
- **Couldn't prepare the port. …**
- **The port didn't respond in time. …**

### Probable cause {#시리얼-포트-열기-실패-원인}

- Windows refused to open the port for a reason other than the two cases above (in use, not found).
- The port opened, but the preparation step that clears its buffers failed.
- The operating system reported a timeout while opening the port. The program itself sets no separate time limit on connecting.
- In **safe mode** the serial port is not opened at all (**Serial ports aren't connected in safe mode.**).

### Checkpoints {#시리얼-포트-열기-실패-점검}

- Expand **Details** and read the original text from Windows.
- Check whether the **Updates** card or the recovery page shows a safe mode notice. → [Safe mode and the recovery page](manual:app-settings#안전-모드)

### Resolution {#시리얼-포트-열기-실패-해결}

1. Plug the USB receiver back in and press **Connect again**.
2. For **Couldn't prepare the port**, press **Disconnect** and then **Connect** again.
3. In safe mode, you can only connect after restarting the program in normal mode.

## Connection lost or not connected {#시리얼-연결-끊김}

Messages shown:

- **Device connection lost**
- **The connection to the device was lost. …**
- **Not connected to a device. Pick a port on the connection screen and connect first.**
- **Couldn't disconnect.**

### Probable cause {#시리얼-연결-끊김-원인}

- Reading from or writing to the port failed while connected. The USB receiver was unplugged or lost USB power.
  The program then closes the connection and shows a **Device connection lost** notification.
- One device not answering does not drop the connection by itself. That is [No response](manual:faq#응답-없음).
- **Not connected to a device** means a device command was sent while not connected.
- **Couldn't disconnect** is a rare case where a request inside the program failed.

### Checkpoints {#시리얼-연결-끊김-점검}

- Check the USB cable, the receiver and the USB hub power.
- Check whether the connection chip in the title bar reads **Disconnected**.

### Resolution {#시리얼-연결-끊김-해결}

1. Check the receiver, then **Connect** again from the **Connection status** panel.
2. If it happens often, reproduce it with the [Serial monitor](manual:serial-monitor) and pass on the log.
   → [The connection suddenly drops](manual:faq#연결이-갑자기-끊김)
3. If **Couldn't disconnect** keeps appearing, restart the program.

## Device scan errors {#검색-오류}

These are the results shown in the **Scan devices** window on **Overview** and in the yellow missing-devices notice.
→ [Scan devices](manual:dashboard#장치-검색)

## No response from an ID {#검색-응답-없음}

Message shown (scan log): **ID N: no response (N ms)**

### Probable cause {#검색-응답-없음-원인}

- The scan asks each ID in the range once. If there is no answer within the **Response timeout**
  (2 seconds by default), it writes this line and moves on to the next ID.
- There is no device with that ID, it is switched off, or the wireless signal does not reach it. Unused numbers in the range always show like this.

### Checkpoints {#검색-응답-없음-점검}

- Check whether it is the ID of a device that should be there.
- Check the device power and its distance from the USB receiver.

### Resolution {#검색-응답-없음-해결}

1. If the device should be there, check its power and distance and press **Start scan** again.
2. If the device is far away and answers slowly, try raising the **Response timeout** on **Setup › Connection**.
   → [No response](manual:faq#응답-없음)

## Scan failed {#검색-실패}

Messages shown:

- **ID N: error — …**
- **Scan failed: …**
- **The device ID isn't valid. Use a number from 1 to 254.**

### Probable cause {#검색-실패-원인}

- If a serial error occurs during the scan, the whole scan stops at that point. Usually the connection was lost, for example because the USB receiver was unplugged.
- The scan range is outside 1–254 (0 is the PC and 255 is for broadcasting to all, so they cannot be used).

### Checkpoints {#검색-실패-점검}

- Get the scan log with **Copy log** and look at the first error line.
- Check that the connection chip in the title bar shows connected.

### Resolution {#검색-실패-해결}

1. If the connection was lost, follow [Connection lost](#시리얼-연결-끊김) to reconnect.
2. Correct the range to within 1–254 and press **Start scan**.

## Saved devices not found by the scan {#검색-누락-장치}

Messages shown:

- **N saved device(s) not found (ID …)**
- **IDs outside the scan range: …**
- **Retries exhausted — N still missing**

### Probable cause {#검색-누락-장치-원인}

- A device on the saved list did not answer in this scan. It is switched off or the wireless signal does not reach it.
- **IDs outside the scan range** means the device's ID was outside this scan's range, so it was never asked.
- When the notice appears, the program asks 3 more times at 10-second intervals. If there is still no answer, **Retries exhausted** appears.
- This notice only appears after a scan finishes. While a scan is running, saved devices that have not been
  checked yet are not treated as not found or as not responding. → [Missing devices](manual:dashboard#누락-장치)

### Checkpoints {#검색-누락-장치-점검}

- Check the power of the devices with the IDs listed in the notice.
- If **IDs outside the scan range** is shown, check that the **Scan range** on **Setup › Connection** covers the whole saved list.

### Resolution {#검색-누락-장치-해결}

1. Check the devices and press **Rescan now**.
2. If there are IDs outside the range, press **Range from saved list** in the scan window or widen the **Scan range**.
   → [Scan range](manual:serial-connection#스캔-범위)
3. If a device is no longer in use, remove it from the saved list. → [Missing devices](manual:dashboard#누락-장치)

## Stop all partly failed {#전체-정지-실패}

Message shown: **Stopped N; N didn't respond (device …)**

### Probable cause {#전체-정지-실패-원인}

**Stop all** sends a stop command to each device on Overview in turn. Because the stop command
gets no reply, it then asks each device for its state once more to confirm. Devices that do not answer
that check are counted as **No response**. If one device fails, the others still get the command.

### Checkpoints {#전체-정지-실패-점검}

- Check on site, with your own eyes, whether the devices whose IDs are listed in the notice have actually
  stopped. The stop command may have got through and only the check failed.

### Resolution {#전체-정지-실패-해결}

1. If any device is still moving, press **Stop all** once more (Esc) or stop it from that device's card.
2. If it still does not answer, check the device power on site. → [Stop all](manual:stop-all)

## Motion file transfer errors {#모션-전송-오류}

These are the results from **Receive from device** (**Receive**) · **Send to device** (**Send**) and
the list's **Refresh** on the **Motion files** tab in device detail. → [Motion files tab](manual:device-files#모션-파일)

> [!WARNING]
> **Receive** and **Send** use dedicated chunked-transfer commands, which currently exist only on the
> virtual device and are not yet in the real board firmware. On a real device it is expected to see
> **Transfer failed: Device did not recognize the command.** (for receiving, **Receive failed: …**).
> Listing works on real devices too.
> → [Motion files cannot be transferred](manual:faq#모션-파일-전송-불가)

Each command is sent up to 5 times, but only when there is no answer (waiting 0.5 · 1 · 2 · 4 seconds
in between). If the device answers, even with an error, it is not sent again.

## Could not confirm whether the file was stored {#모션-저장-미확인}

Message shown: **The device stopped responding and storage could not be confirmed. …**

### Probable cause {#모션-저장-미확인-원인}

- After the whole file was sent, all 5 attempts at the final confirmation (commit) request got no answer.
- Or the answers stopped at a point where the device may already have received every byte (the last chunk, for example).

In other words, the file may or may not have been stored on the device.

### Checkpoints {#모션-저장-미확인-점검}

- Press **Refresh** on the list and check whether the file name is in it and the size is right.
- Check the causes listed under [No response](manual:faq#응답-없음), such as wireless distance and power.

### Resolution {#모션-저장-미확인-해결}

1. Check the file in the list.
2. If it is not in the list or the size differs, **Send** the same file again.

## Transfer failed — not stored {#모션-저장-안-됨}

Messages shown:

- **Transfer failed: the device stopped responding. The file was not stored.**
- **Transfer failed: CRC32 mismatch. The device deleted the incomplete file.**
- **Transfer cancelled. The file was not stored.**

### Probable cause {#모션-저장-안-됨-원인}

- No response — the device did not answer 5 times in a row during sending. If the device does not support
  resuming, the program sends an abort request and the device deletes the incomplete file.
- CRC32 mismatch — the device checked what it received, found it differed from what the PC sent, and
  discarded it. The data was corrupted during transfer.
- Cancelled — **Cancel transfer** was pressed. Nothing is left on the device.

If the device kept the part it received, you see [Transfer stopped — can be resumed](#모션-이어받기) instead.

### Checkpoints {#모션-저장-안-됨-점검}

- If the **Retries** count in the progress display kept rising, the wireless conditions are poor.
- Check the distance and obstacles between the device and the USB receiver, and the device power.

### Resolution {#모션-저장-안-됨-해결}

1. Check the device side, then **Send** the same file again.
2. If the CRC32 mismatch keeps happening, improve the wireless conditions; if it continues, pass on a [Serial monitor](manual:serial-monitor) log.

## Transfer stopped — can be resumed {#모션-이어받기}

Messages shown:

- **Transfer stopped. The device kept …; send the same file again to resume.**
- **The device already holds data. Choose how to send the file. Nothing has been sent yet.**

### Probable cause {#모션-이어받기-원인}

- The device stopped answering during sending, or **Cancel transfer** was pressed. The device keeps the part it received.
- A file of the same name already on the device has not changed.

### Checkpoints {#모션-이어받기-점검}

- If the answers stopped, check the distance and obstacles between the device and the USB receiver, and the device power.
- Check that the file is the same one you sent first. If its contents or name differ, it cannot be resumed.

### Resolution {#모션-이어받기-해결}

1. **Send** the same file under the same name again.
2. Press **Resume** in the **Resume the transfer?** window, or **Start over** to send from the beginning.
   → [Resuming](manual:device-files#이어받기)

## Transfer rejected — blocked before sending {#모션-전송-거부}

Messages shown:

- **The file exceeds the 2 MB limit.**
- **Enter a valid file name.**
- **Transfer rejected: …**

### Probable cause {#모션-전송-거부-원인}

- The selected file is larger than 2 MB (2,097,152 bytes), the maximum size of a single motion file.
- The **File name** is empty, or cannot be used as a file directly inside the `Motion/` folder (a subfolder, for example).

Nothing is sent to the device in this case.

### Checkpoints {#모션-전송-거부-점검}

- Check the file size in Windows File Explorer.
- Check that the **File name** contains no path characters such as `/`.

### Resolution {#모션-전송-거부-해결}

1. Pick a file remade to 2 MB or less.
2. Change the **File name** to just the file name with no path, then **Send**.

## The device answered with an error {#모션-장치-오류}

Messages shown:

- **Transfer failed: …**
- **Receive failed: …**

### Probable cause {#모션-장치-오류-원인}

- The device returned an error or sent a response that could not be understood.
- `Device did not recognize the command.` or **Unsupported CMD (0x..). …** means that device's firmware has
  no chunked-transfer commands (currently true of every real board).
- **Receive failed** also appears when a received chunk arrives at the wrong position or the file being received exceeds 2 MB.

### Checkpoints {#모션-장치-오류-점검}

- Read the original text after the colon.
- Check whether it is a virtual device or a real one. → [Virtual mode](manual:serial-connection#가상-모드)

### Resolution {#모션-장치-오류-해결}

1. If the firmware does not support it, there is nothing the program can do. Ask your installer whether the firmware has been applied.
2. For other errors, try once more; if it repeats, pass on the original text and a [Serial monitor](manual:serial-monitor) log.

## Receive failed {#모션-수신-실패}

Messages shown:

- **Receive failed: the device stopped responding.**
- **Received, but CRC32 does not match the device's stored copy.**
- **Transfer cancelled. Nothing was received.**

### Probable cause {#모션-수신-실패-원인}

- No response — read requests or the CRC check request got no answer 5 times in a row.
- CRC32 mismatch — everything arrived, but the CRC32 of the received contents differs from the value
  the device reported. The data was corrupted while receiving. The file is not saved on the PC in this case.
- Cancelled — **Cancel transfer** was pressed.

### Checkpoints {#모션-수신-실패-점검}

- Check the wireless conditions (distance, obstacles) and the device power.

### Resolution {#모션-수신-실패-해결}

1. **Receive** again. Only files whose CRC32 matched are saved on the PC, so receiving again is safe.

## Loading the list failed {#모션-목록-실패}

Messages shown:

- **Failed to load file list: …**
- **Failed to load motion files: …**

### Probable cause {#모션-목록-실패-원인}

- The device did not answer or answered with an error.
- **Refresh** was pressed while the serial connection was down.

### Checkpoints {#모션-목록-실패-점검}

- Check that the connection chip in the title bar shows connected and that the device card does not read **No response**.

### Resolution {#모션-목록-실패-해결}

1. Check the connection and press **Refresh** again.
2. If there is no answer, follow the steps under [No response](manual:faq#응답-없음).

## Device files errors {#장치-파일-오류}

These are the results shown under **Device files** on the **Files** tab in device detail.
→ [Files tab — Device files](manual:device-files#장치-파일-고급)

## The file list or contents could not be loaded {#파일-불러오기-실패}

Messages shown:

- **Couldn't load the file list.**
- **Couldn't load the file content.**
- **Only part of … arrived. Saving is blocked.**

### Probable cause {#파일-불러오기-실패-원인}

- The device did not answer, or sent an unreadable response or an error.
- Only part received — the device sent less than the file size it reported. The device cut the file short when sending.

### Checkpoints {#파일-불러오기-실패-점검}

- Check the connection state and whether the device is answering.
- Look at the received and total byte counts in the yellow warning.

### Resolution {#파일-불러오기-실패-해결}

1. Reload the list with **Refresh**, then open the file again.
2. If it keeps getting cut off, the cause is the wireless conditions or the device firmware. → [Save blocked](manual:faq#저장-차단됨)

## Save failed or save blocked {#파일-저장-실패}

Messages shown:

- **Couldn't save the file.**
- **Didn't save …: it hasn't been read intact. Reload the file, then save.**
- **Save blocked**

### Probable cause {#파일-저장-실패-원인}

- Could not save — the device did not answer or answered with an error. The contents may also have exceeded the allowed size.
- Not read intact — the file has never been read to the end without being cut off, so the program
  blocked the save. Saving as-is would remove the part that was never received from the device.
  Nothing is sent to the device.

### Checkpoints {#파일-저장-실패-점검}

- Check whether there is a yellow warning (truncated, read failed) above the editor.

### Resolution {#파일-저장-실패-해결}

1. Reload the file, confirm the warning is gone, then make your edits and **Save to device**.
   → [Save blocked](manual:device-files#저장-차단됨)
2. If it failed because of a response problem, check the connection and **Save to device** again.

## Verification failed {#파일-검증-실패}

Messages shown:

- **Couldn't compare with the file on the device.**
- **The content differs from the file on the device.**

### Probable cause {#파일-검증-실패-원인}

- Could not compare — the device did not answer the verification request or answered with an error.
- Content differs — the editor contents differ from the file on the device. It has not been saved yet, or the save failed.

### Checkpoints {#파일-검증-실패-점검}

- Check that you have not edited the contents further since the last **Save to device**.

### Resolution {#파일-검증-실패-해결}

1. If the contents differ, **Save to device** and then **Verify** again.
2. If the comparison could not be made, check the connection and **Verify** again.

## Power relay errors {#전원-오류}

These errors appear on the **Power** tab in device detail. → [Switching power on / off](manual:device-power#전원-조작)

## The relay is not unlocked {#전원-잠금-거부}

Messages shown:

- **Power wasn't switched: the relay isn't unlocked. Slide to unlock, then press within 15 seconds.**
- **The reboot command wasn't sent: the relay isn't unlocked. Slide to unlock, then press within 15 seconds.**
- **Couldn't unlock the relay.**

### Probable cause {#전원-잠금-거부-원인}

- More than 15 seconds passed after unlocking so it locked again, or the request was sent without unlocking. Nothing is sent to the device in this case.
- Leaving the tab or switching to another device locks it again immediately.
- **Couldn't unlock the relay** is a rare case where a request inside the program failed.

### Checkpoints {#전원-잠금-거부-점검}

- Check whether the lock indicator reads **● Safety lock** or **● Control enabled**, and the number in **Auto-lock in Ns**.

### Resolution {#전원-잠금-거부-해결}

1. Drag the **▶ Slide to unlock relay** slider all the way to unlock.
2. Within 15 seconds, press **Cut power (OFF)** or **Apply power (ON)**, or **Reboot MCU** for a reboot.
   → [The power buttons cannot be pressed](manual:faq#전원-버튼-비활성)

## The power could not be switched on or off {#전원-실패}

Messages shown:

- **Couldn't switch the power.**
- **An error occurred while sending the reboot command.**

### Probable cause {#전원-실패-원인}

- There is no serial connection, or it was lost.
- The power command could not be sent, or the device did not answer the state check after the command.

### Checkpoints {#전원-실패-점검}

- Check the connection chip in the title bar and whether the device is answering.
- Check whether the **Main power** value under **Current status** changed. The command may have got through and only the check failed.

### Resolution {#전원-실패-해결}

1. Check the connection, unlock again and press again.
2. If there is no answer, follow the steps under [No response](manual:faq#응답-없음).

## The error could not be cleared {#전원-에러-클리어-실패}

Message shown: **Couldn't clear the error.**

### Probable cause {#전원-에러-클리어-실패-원인}

- The **Clear error** request could not be sent to the device, or the device did not answer.

### Checkpoints {#전원-에러-클리어-실패-점검}

- Check whether **Error status** still reads **Error detected**.

### Resolution {#전원-에러-클리어-실패-해결}

1. Check the connection and press **Clear error** again (no unlocking needed).
2. If it stays, check the cause of the error (overload and so on) on site. → [Clearing the error state](manual:device-power#오류-상태)

## The device could not be confirmed after a reboot {#전원-재부팅-미확인}

Messages shown:

- **The device accepted the reboot command but didn't respond again within 30 seconds.**
- **Couldn't confirm that the device got the command. It isn't sent again automatically, so the device can't reboot twice.**

### Probable cause {#전원-재부팅-미확인-원인}

- **Didn't respond again** — the device got the command, but rebooting takes longer than 30 seconds or it did not rejoin the radio link afterwards.
- **Couldn't confirm** — the command never reached the device, or the device got it and its response was lost on the radio link. It may already have rebooted.
- Firmware that does not know the MCU reboot command may also stay silent.

### Checkpoints {#전원-재부팅-미확인-점검}

- Wait a moment and check on the dashboard whether the device is responding again.
- In the [serial monitor](manual:serial-monitor), look at the `REBOOT` request and the `PING` responses after it.

### Resolution {#전원-재부팅-미확인-해결}

1. If the device is responding again, there is nothing more to do.
2. If there is still no response after a minute, follow the steps under [No response](manual:faq#응답-없음).
3. Unlock again and press **Reboot MCU** only once you know that the device did not reboot.

## The device does not accept an MCU reboot {#전원-재부팅-미지원}

Messages shown:

- **This device's firmware doesn't support MCU reboot.**
- **The device refused the reboot command.**

### Probable cause {#전원-재부팅-미지원-원인}

- The device's firmware has no MCU reboot command. The command is new, and existing firmware does not support it.
- Refused — the firmware knows the command but answered that it will not carry it out now. The device's reason is shown in parentheses.

### Checkpoints {#전원-재부팅-미지원-점검}

- In the [serial monitor](manual:serial-monitor), look at the response to the `REBOOT` request.

### Resolution {#전원-재부팅-미지원-해결}

1. The device did not reboot, so you can go on using it as it is.
2. If you need MCU reboot, ask your installer to check the firmware.

## Operating hours errors {#운영시간-오류}

These errors appear on **Setup › Operating hours**. → [Operating hours sync](manual:operating-hours)

## Operating hours could not be loaded from the server {#운영시간-서버-로드}

Messages shown:

- **Couldn't load from the server**
- **No store is selected. Pick a store in Store & server settings and save.**
- **The server's operating hours could not be confirmed, so nothing is sent to devices. …**

### Probable cause {#운영시간-서버-로드-원인}

- No store is selected (the connection wizard was not finished).
- The server could not be reached or answered with an error (the original text follows).
- When loading from the server fails, the values on screen may be defaults or earlier values, so every button that sends to devices is blocked.

### Checkpoints {#운영시간-서버-로드-점검}

- Check that a store is shown on the registration status card on **Setup › Store & server**.
- Check whether the server chip in the title bar reads **Offline**.

### Resolution {#운영시간-서버-로드-해결}

1. If there is no store, pick one with the connection wizard. → [Connection wizard](manual:server-setup#등록-마법사)
2. For a server problem, find the cause with the [server connection test](#서버-연결-테스트-오류).
3. Once fixed, press **Load from server** again. Sending to devices only works after it succeeds.

## Invalid time values {#운영시간-잘못된-시간}

Messages shown:

- **Enter the time as HH:MM (00:00–23:59)**
- **Open and close times are the same. …**
- **Open must be earlier than close, and …**
- **Operating hours must cover all seven days before they can be sent to a device.**

### Probable cause {#운영시간-잘못된-시간-원인}

- A time field contains something other than `HH:MM`.
- The open and close times are the same, run past midnight (the close time is earlier than the open time), or fall outside 00:00–23:59.
- If the server master schedule has a day like this, the buttons that send to devices are blocked.

### Checkpoints {#운영시간-잘못된-시간-점검}

- Look at the day rows marked in red and the **N invalid value(s)** indicator.

### Resolution {#운영시간-잘못된-시간-해결}

1. Correct the times for those days. For days off, use the closed switch.
2. Hours that run past midnight cannot be sent. Enter a close time of 23:59 or earlier.
3. After correcting, **Push to server** and then send to the devices. → [Server master schedule](manual:operating-hours#서버-마스터-스케줄)

## Device not responding or device error {#운영시간-장치-오류}

Messages shown:

- **No response** — **The device did not respond. Check the connection and the device ID.**
- **Device error** — **The device answered the read request with an error.**
- **Could not send to #N**

### Probable cause {#운영시간-장치-오류-원인}

- No response — the device is switched off, the wireless signal does not reach it, or the device ID is wrong.
- Device error — the device refused the request or sent a response that cannot be used.
- **Nothing stored** is not an error; it means operating hours have never been sent to that device.

### Checkpoints {#운영시간-장치-오류-점검}

- Check the serial connection and the state of the device cards on Overview.

### Resolution {#운영시간-장치-오류-해결}

1. Press **Re-read device**. → [Re-reading a device](manual:operating-hours#장치-값-다시-읽기)
2. If there is no answer, follow the steps under [No response](manual:faq#응답-없음).
3. For **Nothing stored**, send with **Send to this device**.

## Mismatch or batch send/compare failed {#운영시간-불일치}

Messages shown:

- **Mismatch**
- **Failed: …**
- **Batch send failed · …**
- **Batch compare failed · …**
- **Failed to communicate with the device.**

### Probable cause {#운영시간-불일치-원인}

- Mismatch — the operating hours stored on the device differ from the server master schedule. They have not been sent yet, or were changed elsewhere.
- Failed: … — in **Send to all**, the devices with the IDs shown did not answer or answered with an error.
- Batch send failed · Batch compare failed — the batch job itself could not start (no connection, and so on). There are no per-device results.

### Checkpoints {#운영시간-불일치-점검}

- See the per-device results with **Show results**.

### Resolution {#운영시간-불일치-해결}

1. Send to mismatched devices again with **Send to this device** and check with **Compare this device**.
   → [Comparing with devices](manual:operating-hours#장치와-비교)
2. For failed devices, check the connection and power, then run **Send to all** again.
3. If the batch job itself failed, check the serial connection first.

## Update errors {#업데이트-오류}

When something fails on the **Updates** card on **Setup › App**, the stage that failed and the reason appear in red.
→ [Updates](manual:app-settings#업데이트)

## Could not connect to the update server {#업데이트-연결}

Messages shown:

- **DNS lookup — …**
- **Server connection (TCP) — …**
- **Secure connection (TLS) — …**
- **Server response (HTTP) — …**

### Probable cause {#업데이트-연결-원인}

- DNS lookup — the update server name could not be resolved (internet down, DNS problem).
- Server connection (TCP) — the update server could not be reached (firewall, server down).
- Secure connection (TLS) — the encrypted connection could not be set up (proxy interception, wrong PC date, certificate problem).
- Server response (HTTP) — the connection opened, but an error response came back, the response was cut off, or nothing came within 20 seconds.

Several servers are tried in turn, so you may see something like **Server N/M failed: …**.

### Checkpoints {#업데이트-연결-점검}

- Check that the internet works and that the PC date and time are right.
- Compare with whether the [server connection test](#서버-연결-테스트-오류) works on the same network.

### Resolution {#업데이트-연결-해결}

1. Check the network and press **Check now** again.
2. If the network blocks it, ask whoever looks after the network to allow access to the update server.
3. If it is not urgent, you can leave it. The program checks again by itself later. → [Automatic checks](manual:app-settings#자동-확인)

## Update manifest or signature errors {#업데이트-서명}

Messages shown:

- **Update manifest — …**
- **Signature check — …**

### Probable cause {#업데이트-서명-원인}

- Update manifest — the update information the server sent is damaged, too large, out of date, or changed during installation.
- Signature check — the update file's signature is missing, malformed, or not made with a key this program trusts.
  A file that may have been tampered with is not installed.

### Checkpoints {#업데이트-서명-점검}

- Check that a company proxy is not altering what is downloaded.
- Check that the **Channel** is the one you intend. → [Channel](manual:app-settings#채널)

### Resolution {#업데이트-서명-해결}

1. Press **Check now** again after a while (this resolves it if a release was being published).
2. If the signature check keeps failing, do not install; capture this screen and tell whoever handles releases.

## Download or install failed {#업데이트-설치}

Messages shown:

- **Download — …**
- **Install — …**
- **An update check or install is in progress. Try again when it has finished.**

### Probable cause {#업데이트-설치-원인}

- Download — the download was interrupted or could not be saved (network, disk space).
- Install — the installer could not be started (permissions, blocked by a security program).
- In progress — a check or install is already running.

### Checkpoints {#업데이트-설치-점검}

- Check the free disk space.
- Check whether a security program blocked the installer from running.

### Resolution {#업데이트-설치-해결}

1. If the version to install has already been found, **Install now** is enabled; press it again.
2. If something is in progress, wait until it finishes.
3. If it keeps failing, install directly from the installer file.

## Updates not set up {#업데이트-설정}

Messages shown:

- **Updates not set up**
- **Updater configuration — …**

### Probable cause {#업데이트-설정-원인}

This build of the program has no update signing key or update server address, or they are invalid, so updates are turned off.
It is not something that can be fixed on the PC.

### Checkpoints {#업데이트-설정-점검}

- Read the reason shown on the card. → [Updates not set up](manual:app-settings#설정-안-됨)

### Resolution {#업데이트-설정-해결}

1. The program works normally, so you can keep using it.
2. Install new versions directly from the installer file, and capture this screen and tell whoever handles releases.

## Version lookup failed {#버전-조회-실패}

This is when **Firmware version** · **Protocol version** · **Device kind** near the bottom of the **Inspect** tab in device detail show **—**.
→ [Device information](manual:device-inspect#장치-정보)

### Probable cause {#버전-조회-실패-원인}

- The firmware does not support the version lookup command. The current real board firmware does not
  include it, so **—** is expected on real devices.
- The device did not answer, or the answer was not 9 bytes long. The lookup is done only once, when the detail opens.
- In virtual mode it is always **—**.
- If the value is `0.0.0.0`, the device really reported that value. The program never fills in an unknown
  version as `0.0.0.0` (unknown shows as **—**). Most likely it is a default the firmware never set.

### Checkpoints {#버전-조회-실패-점검}

- Hover over **—** to see the reason (for example `No response from device.`).
- **Unsupported CMD (0x07). …** means the device answered that it has no version lookup command.

### Resolution {#버전-조회-실패-해결}

1. For a response problem, check the connection and press ↻ **Refresh versions**.
2. If the firmware does not support it or the value is `0.0.0.0`, there is nothing to do on the program side. If needed, ask your installer about the firmware version.

## Time synchronization failed {#시간-동기화-실패-오류}

Messages shown:

- **Couldn't reach the time server — using the PC clock**
- **Using PC clock** in the title bar

### Probable cause {#시간-동기화-실패-오류-원인}

- The program gets the time from internet time servers (`time.windows.com` and others, UDP port 123)
  to correct the time sent to devices. None of these servers could be reached (internet down, a firewall blocking UDP 123).
- This message appears when sync has never succeeded yet. Failures after one success keep using the last correction.
- Sync does not change the Windows clock. It only adds the correction to the time sent to devices.

### Checkpoints {#시간-동기화-실패-오류-점검}

- On the **Time sync status** card on **Diagnostics › Connection status**, hover over the message to see the original error.
- Check that the internet works.

### Resolution {#시간-동기화-실패-오류-해결}

1. Press **Sync now** on the **Time sync status** card.
2. If it keeps failing, ask whoever looks after the network to allow time server (UDP 123) traffic.
3. In the meantime the PC clock is used as-is, so check that the Windows clock is right.
   → [Time synchronization fails](manual:faq#시간-동기화-실패)

## General error notifications {#일반-오류}

Common errors that appear as notifications at the bottom of the screen or in red text on each screen. The same message can appear on several screens.

## A setting is missing {#일반-설정-안-됨}

Messages shown:

- **No store is selected. …**
- **The server address isn't valid. …**
- **Server sync is turned off. …**
- **Device N isn't linked to a server item. …**
- **Serial ports aren't connected in safe mode.**

### Probable cause {#일반-설정-안-됨-원인}

- A setting the task needs (store, server address, server sync, device–object link) is empty or turned off.
- The program is running in safe mode, so the serial connection was blocked.

### Checkpoints {#일반-설정-안-됨-점검}

- Look at the registration status card on **Setup › Store & server** and at [Object mapping](manual:server-setup#오브제-매핑).

### Resolution {#일반-설정-안-됨-해결}

1. Set the store and server address again with the connection wizard. → [Connection wizard](manual:server-setup#등록-마법사)
2. Turn on server sync with the **Server sync** switch on the registration status card.
3. Link devices with **Fix device links**.
4. For safe mode, see [Safe mode and the recovery page](manual:app-settings#안전-모드).

## Server response errors {#일반-서버-응답}

Messages shown:

- **The server ran into a problem. Please try again in a moment.**
- **Couldn't read the server's response. …**
- **The server reported an error. Try again in a moment.**
- **The server has a temporary problem**

### Probable cause {#일반-서버-응답-원인}

- The server answered with an internal error (`HTTP 5xx`), or sent an empty or unreadable response. Mostly this is not a problem with this PC.

### Checkpoints {#일반-서버-응답-점검}

- On **Diagnostics › Server traffic**, look at the failed request and the original text the server sent. → [Traffic list](manual:server-traffic#트래픽-목록)

### Resolution {#일반-서버-응답-해결}

1. Try again in a few minutes.
2. If it continues, pass the [diagnostic log](manual:diagnostics-status#진단-로그) to the server administrator.

## Timeouts {#일반-시간-초과}

Messages shown:

- **Timed out waiting for a response. …**
- **The server didn't respond in time. …**

### Probable cause {#일반-시간-초과-원인}

- A device or the server did not answer within the set time. For a device, it is the wireless conditions or power; for the server, network delay or server load.

### Checkpoints {#일반-시간-초과-점검}

- Work out whether it was a device task or a server task.

### Resolution {#일반-시간-초과-해결}

1. For a device, follow the steps under [No response](manual:faq#응답-없음); for the server, follow the [server connection test](#서버-연결-테스트-오류).
2. Try again after a moment.

## Device response errors {#일반-장치-응답}

Messages shown:

- **The device isn't responding. …**
- **The received data was corrupted. …**
- **The device sent an unexpected response. …**

### Probable cause {#일반-장치-응답-원인}

- Not responding — the device is switched off or the wireless signal does not reach it.
- Corrupted — the check value (checksum, CRC) of the received data does not match. This is wireless interference.
- Unexpected response — the device answered in a format this program does not know. The firmware may not support that feature.

### Checkpoints {#일반-장치-응답-점검}

- Look at the traffic to and from that device in the [Serial monitor](manual:serial-monitor).

### Resolution {#일반-장치-응답-해결}

1. Try again.
2. If there is no answer, see [No response](manual:faq#응답-없음); if unexpected responses repeat, ask your installer to check the firmware.

## Save failed {#일반-저장-실패}

Messages shown:

- **Couldn't save the settings. Check disk space and folder permissions.**
- **Couldn't read the saved device list file. …**
- **The saved device list file is corrupt. …**
- **Couldn't find the folder that holds the settings file.**

### Probable cause {#일반-저장-실패-원인}

- The settings file or the saved device list file could not be written or read. The disk is full,
  there is no folder permission, or a security program blocked it.
- The file is damaged, or was created by a newer version of this program.

### Checkpoints {#일반-저장-실패-점검}

- Check the free disk space.
- Check where the settings file is with **Advanced › Open settings file**. → [Settings file](manual:advanced-settings#설정-파일)

### Resolution {#일반-저장-실패-해결}

1. Free up space and save again.
2. If the saved device list is damaged, edit the list again and save it. If the file was made by a newer version, update the program.
3. If it continues, restart the program.

## API key store error {#일반-api-키-저장소}

Message shown: **Couldn't store or read the API key securely. Restart the app and try again.**

### Probable cause {#일반-api-키-저장소-원인}

- The API key is kept in Windows Credential Manager. That store could not be read or written.

### Checkpoints {#일반-api-키-저장소-점검}

- Check that **API key** on the registration status card reads **Saved**.

### Resolution {#일반-api-키-저장소-해결}

1. Restart the program.
2. If the key is gone, add it again with **Add key**. → [API key](manual:server-setup#api-키)

## The same task is already running {#일반-작업-중}

Messages shown:

- **The same task is already running. …**
- **A connection test is already running.**
- **An update check or install is in progress. …**

### Probable cause {#일반-작업-중-원인}

- The same task (connection test, update, scan and so on) is already running, so the new request was not accepted.

### Checkpoints {#일반-작업-중-점검}

- Check that you have not started the same task from another screen.

### Resolution {#일반-작업-중-해결}

1. Try again once the running task has finished.

## Input errors {#일반-입력값}

Messages shown:

- **The device ID isn't valid. Use a number from 1 to 254.**
- **That value can't be processed. …**
- **The server didn't accept the request. Check the values you entered.**

### Probable cause {#일반-입력값-원인}

- The device ID is outside 1–254, or an input is outside the allowed range or format.
- The server rejected the values sent as a format error (`400` · `409` · `422`).

### Checkpoints {#일반-입력값-점검}

- Look again at the value you just entered.

### Resolution {#일반-입력값-해결}

1. Correct the value and try again.
2. If the server keeps rejecting it, pass the original text from [Server traffic](manual:server-traffic#트래픽-목록) to the server administrator.

## Unknown errors {#일반-알-수-없음}

Messages shown:

- **An unexpected error occurred**
- **Couldn't finish the task. Please try again in a moment.**
- **An unknown error occurred.**

### Probable cause {#일반-알-수-없음-원인}

- An error the program could not classify, or one it could not handle internally.

### Checkpoints {#일반-알-수-없음-점검}

- Note down what you pressed just before.

### Resolution {#일반-알-수-없음-해결}

1. Try again; if it repeats, restart the program.
2. Pass on how to reproduce it and the settings file. → [An unknown error notification appears](manual:faq#알-수-없는-오류)
