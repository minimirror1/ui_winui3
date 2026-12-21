---
id: date-override
title: Date exceptions
section: setup
order: 10
parent: operating-hours
since: 1.1.20
summary: Register a closure or short day by date, and ACC changes the devices' hours for that date only and puts the weekly schedule back afterwards.
keywords: [date exceptions, exception, closure, holiday, temporary closure, short day, specific date, add exception#예외-추가, change hours#예외-추가, this weekend#예외-추가, devices#예외-추가, save and apply now#예외-추가, 7 days#적용과-원복, restore#적용과-원복, weekly baseline#적용과-원복, SET_OPERATE_TIME#확인-방식, MT_SC.TXT#확인-방식, retry#확인-방식, verification failed#확인-방식, resend#확인-방식, auto re-check#확인-방식, re-check now#확인-방식, device status#예외-목록, turn off#예외-목록, include again#예외-목록, history#이력, audit log#이력, restored at startup#시작할-때, this PC only#이-pc에만]
---

# Date exceptions

The **Date exceptions** tab of **Setup › Operating hours** registers hours that apply **on particular dates
only**, such as a Christmas closure or a short day for an event. When the date comes, ACC changes that
weekday's line on the devices to the exception value, and once the date has passed it puts the weekly
baseline back. The usual hours per weekday are handled on the **Weekly schedule** tab — see
[Operating hours sync](manual:operating-hours).

> [!NOTE]
> A device does not know dates; it stores seven weekday lines, Monday to Sunday. A date exception
> therefore works by changing that date's weekday line ahead of time and restoring it after the date.
> ACC does this on this PC only while it is running and connected to the USB receiver.

## Stored on this PC only {#이-pc에만}

Date exceptions are not uploaded to the server; they are stored **on this PC only**. The top of the tab
says so too: “Date exceptions apply only to devices connected to this PC. Register them separately on
other ACC PCs.”

- They apply to the devices in this PC's saved list and the devices found by a device scan.
  → [Saved list](manual:dashboard#저장-목록)
- If the store has several ACC PCs, register the exceptions on each PC. One PC's exceptions do not show on another.
- In **Virtual mode** nothing is written to devices.

> [!WARNING]
> The changes and restores are made by a background task. If background tasks are off because the
> program was started without an API key, the top of the tab shows “Background tasks are off, so
> automatic apply is paused.” and **Re-check now** is off. Exceptions can still be registered, but
> nothing is written to the devices. → [Server connection failed](manual:faq#서버-연결-실패)

## The screen {#화면-구성}

- **Title line** — the **This PC** badge, **Date exceptions**, the PC name and the device count. The line
  below counts **Planned** · **Active** · **Retrying** · **Failed** exceptions and the devices with a known
  weekly baseline, and shows the last check and the next automatic re-check.
- **Re-check now** — reads the devices and compares them right away instead of waiting. → [How it checks](#확인-방식)
- **Add exception** — registers a new exception. → [Adding an exception](#예외-추가)
- **Upcoming · active (N)** — the exceptions that have not ended. Ended ones move down to
  **Past exceptions (N)**; **View all history** beside it opens the history of every exception.
- **Right-hand side** — the exception calendar (**Previous month** / **Next month**), the **Write · verify rule**,
  and a summary under **Applies to** · **Auto re-check** · **On failure** · **History**.

With no exceptions yet, “No date exceptions yet” appears with a pointer to **Add exception**.

## Adding an exception {#예외-추가}

1. Press **Add exception**. The **Add date exception** dialog opens.
2. Choose the **Type**.
   - **Closed** — the store is closed on that date.
   - **Change hours** — enter the **Open** and **Close** times as 24-hour `HH:MM`. Hours past midnight
     are not supported, and the opening time must be earlier than the closing time.
3. Under **Date**, choose the **Start date** and **End date**. The same date applies to one day. The
   **Today**, **Tomorrow** and **This weekend** buttons fill them in. Past dates cannot be chosen.
4. Choose the **Devices**.
   - **All devices (N connected to this PC)** — every device of this PC.
   - **Select · exclude devices** — unchecked devices keep the weekly schedule. At least one device must
     be selected.
5. Optionally give it a name in **Memo** (for example, Christmas closure). The list and notifications use this name.
6. Check in the **Preview** when what is written and when it is restored, then press the save button.
   - If the start date is within 7 days from today, the button reads **Save and apply now**, and saving
     writes to the devices at once. The dialog also shows a note starting “This date is within 7 days.”
     (“This is today.” for today).
   - For a later date the button reads **Save**, and the text beside it says from when the line is written
     (“Applies automatically from …”).

When it cannot be saved, the reason shows in the dialog.

- If an exception already exists for the date, “An exception already exists for this date” appears.
  Exceptions cannot overlap, so edit the existing one.
- A selected device with no **weekly baseline** yet is put on hold (see [Applying and restoring](#적용과-원복)).

## Applying and restoring {#적용과-원복}

A device's weekday line carries the value of **the nearest date with that weekday** (today included).
So an exception for date D

- is written to that weekday line from 6 days before D (the day after the same weekday last passed). If
  that time has already come when you register it, it is written at once;
- is restored to the **weekly baseline** at the first chance from the day after D.

The date turns at **00:05** in the store's time zone, leaving five minutes for device clocks that may
still be on the previous day just after midnight. An exception over several days writes every weekday
line in its range; ranges longer than 7 days follow the same rule.

The **weekly baseline** (restore value) is each device's weekday values to go back to after an exception.

- When the device receives the weekly schedule through **Send to this device** or **Send to all** on the
  **Weekly schedule** tab, that becomes its weekly baseline.
- Weekday lines without an exception are recorded as the baseline whenever ACC reads `MT_SC.TXT` from the device.
- A device without a baseline is not written to, because there would be nothing to restore. Its status
  reads **No weekly baseline · on hold** with the note “No weekly baseline for …”. Send the weekly
  schedule to that device once from the **Weekly schedule** tab.
- If a restore used the cached server schedule, the notification “Restored from the cached server
  schedule.” appears. Send the weekly schedule once to settle the baseline.

**Delete** asks first, because the devices that already hold the exception have their weekday line put
back to the weekly baseline at once. An exception that has not been written to any device is simply
removed, and that date follows the weekly schedule.

## How it checks {#확인-방식}

ACC writes and checks each device in two steps.

1. **Step 1 · SET response** — the seven weekday lines are sent with SET_OPERATE_TIME. The device uses
   the new values at once and stores them in `Setting/MT_SC.TXT`. ACC checks that the device answered OK.
2. **Step 2 · MT_SC.TXT check** — `MT_SC.TXT` is read back and compared with what was sent.
   GET_OPERATE_TIME is not used.

- Each device gets up to 3 attempts (the first plus 2 automatic retries). If they all fail, it is marked
  **Verification failed · retry needed**.
- While an exception is pending, `MT_SC.TXT` is read first every 15 minutes, and only devices whose
  values differ are written again. A device that answers again after not answering is checked again too.
- **Re-check now** does this check at once instead of waiting 15 minutes.

**Show device status** on an exception row (or in its **⋯** menu) opens a table per device, with the
columns **Device** · **Step 1 · SET response** · **Step 2 · MT_SC.TXT check** · **Status** · **Next
auto re-check**. The step 2 cell shows **Match**, **Mismatch** with the differing days, or
`— (stopped at step 1)`. Retry a failed device with **Resend** on its row, or all failed devices of an
exception with **Retry failed devices only**.

> [!WARNING]
> If you edit and save `MT_SC.TXT` of a device with an active exception on the **Files** tab, the next
> check puts the exception value back. → [Schedule editor](manual:device-files#스케쥴-편집기)

## Reading the list {#예외-목록}

An exception row shows the date (highlighted for today), the memo, the type (**Closed** or
**Hours 10:00–18:00**) and a status chip, with when its weekday lines are written and restored and how
many devices it reaches below.

| Status | Meaning |
|--------|---------|
| **Planned** | It is not time to write yet |
| **Waiting to send** | It is time; waiting for its turn |
| **Verifying** | Written; being checked against `MT_SC.TXT` |
| **Applied · MT_SC verified** | Verified on every target device |
| **Partially applied · N failed** | Some devices could not be verified |
| **Verification failed · retry needed** | The automatic retries failed too. Use **Resend** |
| **Restoring · verifying** / **Restored** | The date has passed and the weekly baseline is being put back / is back |
| **No weekly baseline · on hold** | Not written, because there is nothing to restore |
| **Off** | A turned-off exception. Nothing is written |
| **No target devices** | There is no device to apply it to |

The **⋯** menu at the end of the row has **Edit** · **Turn off** (**Turn on** for an exception that is
off) · **Show device status** · **View history** · **Delete**. Ended exceptions have no **Edit** or **Turn off**.

If a device was excluded [when sending the weekly schedule](manual:operating-hours#예외-충돌), the
exception shows **Excluded from exception (manual send …)**. Until the exception ends, **Include again**
puts that device back.

## History {#이력}

**View history** (one exception) or **View all history** (all) opens a history window with the columns
**Time** · **Event** · **Device answer** · **By**. It records exceptions being added, edited and deleted, each send and
response, `MT_SC.TXT` checks, retries, automatic re-checks, late restores, the choice made in a manual
send conflict, and `MT_SC.TXT` saves from the Files tab.

The history is written to `date-override-audit.jsonl` on this PC, and entries older than 90 days are removed.

## When the program starts {#시작할-때}

If an exception's date passed while ACC was off, or today's exception has not been written yet, ACC
handles it first at the next start and says so in a notification.

- “Restored at startup — …” — the weekday lines of exceptions that ended were set back to the weekly schedule.
- “Applied today's exception at startup — …” — today's exception was applied late.
- If the devices have not confirmed it yet, the sentence says so instead.

The notification also counts the step 1 and step 2 results, and **Details** jumps to the exception.

> [!NOTE]
> If the date-exception file cannot be read, it is set aside and the top of the tab shows “A
> date-exception file could not be read and was set aside.” Check the list and register missing exceptions again.
