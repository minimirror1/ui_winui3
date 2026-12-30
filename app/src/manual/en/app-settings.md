---
id: app-settings
title: App settings, updates, startup and release notes
section: setup
order: 40
summary: Change the theme, language, country and time zone, check for and install updates, choose whether the app opens at Windows sign-in, and read the version history.
keywords: [app settings, theme#화면-모드, color mode#화면-모드, dark, light, language#언어, country code#국가시간대, country#지역-검색, country name#지역-검색, time zone#국가시간대, timezone#지역-검색, time zone search#지역-검색, city#지역-검색, Singapore#지역-검색, SG#지역-검색, UTC#지역-검색, DST#국가시간대, store-based default#매장-기준, match the store#매장-기준, store region#매장-기준, time zone mismatch#매장-기준, update#업데이트, updates#업데이트, check now#업데이트, channel#채널, update channel#채널, stable#채널, canary#채널, pre-release#채널, cancel check#확인-진행, automatic update#자동-확인, required update#필수-업데이트, updates not set up#설정-안-됨, safe mode#안전-모드, recovery page#안전-모드, settings backup#설정-백업, startup#시작프로그램, launch at startup#시작프로그램, startup apps#시작프로그램, open at sign-in#시작프로그램, auto start#시작프로그램, run at login#시작프로그램, Task Manager#시작프로그램, release notes#릴리즈-노트, version#릴리즈-노트]
screens: [setup/app, release-notes]
---

# App settings, updates, startup and release notes

**Setup › App** is the screen for the program's own settings.
It has three cards, **App settings**, **Country & time zone** and **Updates**, plus a link to the
release notes. On Windows there is a fourth card, **Startup**, in the same column as **Updates**,
below the release notes link.

## App settings {#앱-설정}

### Theme {#화면-모드}

*Choose the app color mode*

- **Use Windows setting** — follows the Windows light/dark setting.
- **Light**
- **Dark**

The colors change as soon as you pick one, and then the **Restart the app?** dialog appears.

> **The theme has been saved. Restart the app to apply it fully to every window and
> screen element.**

**Restart now** restarts the program. **Later** keeps using it as it is.
If the automatic restart fails you get the **Restart unavailable** dialog — restart by hand.

> [!SINCE 1.1.9]
> Theme selection is available from 1.1.9.

### Language {#언어}

Pick **한국어**, **English** or **中文 (简体)**. It changes immediately and is kept for the next run.

## Country & time zone {#국가시간대}

These values are used to build the time sent to the devices. Both fields are search boxes: typing
opens a list of suggestions.

- **Country code** — *2-letter country code (e.g. KR) — type a code or name and pick from the list*.
  Every ISO 3166-1 country is listed; each suggestion shows both names and the code, such as
  **South Korea / 대한민국 / KR**. A code that is not on the list shows **Not an ISO 3166-1 country
  code. Pick one from the list.** and is not saved. Picking one also selects that country's first
  time zone under **Time zone**.
- **Time zone** — when closed it shows country · city · current offset, such as
  **South Korea · Seoul (UTC+9)** (a country with a single zone has no city: **Singapore (UTC+8)**).
  The offset is for today's date, so it shifts with daylight saving time. Picking one also changes the
  country code to match.

### How to search {#지역-검색}

Click a field and type; the suggestions narrow as you go. `↑` `↓` move, `Enter` picks, `Esc` closes
only the list. **Country code** also saves a listed code you typed when you leave the field;
**Time zone** keeps its old value if you leave without picking.

| You type | It finds |
|----------|----------|
| **japan**, **대한**, **KR**, **미국** | Countries (Korean name · English name · code · common aliases) |
| **new york**, **도쿄** | Cities (English or Korean) |
| **UTC+9**, **+5:30** | Zones at that offset right now |

Typing only a country such as **united states** lists every zone of that country (for example
**United States · New York (UTC-5)**). With many time-zone matches only the first 50 show, followed by
**N more. Keep typing to narrow it down.** When no time zone matches you see **No matches**.

### Store-based default {#매장-기준}

When this PC is connected to a store, the store's region (the country and time zone registered on
the server) becomes the **default** for these fields.

- It is applied automatically **once per store**. A value you change afterwards is never overwritten.
- Under the fields a line names the store's region, such as
  **Based on store '{store}': South Korea · UTC+09:00**.
- When the current values differ from the store in country or offset, a yellow box
  **The time zone doesn't match the store's region** shows the store region next to
  **This PC's setting** (*Operating hours and displayed times may not line up.*).
  **Match the store** switches to the store's country and time zone. If the difference is
  intentional you can leave it; the warning never blocks saving.
- If the store details cannot be read from the server (no key, offline), only the store country
  saved on this PC is compared.

A store's time zone on the server may be only an offset number, such as `-7`, `-8` or `UTC-8`. That
may not be enough to choose a region: the regions at that offset can change their clocks differently
during the year (a US store with `-7`, for example). In that case:

- The country and time zone are not applied automatically, and a yellow box
  **The store's time zone needs checking** appears
  (*Store '{store}' only gives an offset ({offset}), which doesn't identify one region. Choose the store's region in the time zone box above.*).
  Pick the store's region under **Time zone**.
- There is no offset warning and no **Match the store** button. If the country differs,
  **The time zone doesn't match the store's region** can still appear, also without the button.
- The box stays while the server value is unchanged, even after you pick a region. Updating the
  program does not automatically change settings already saved on this PC.

Values that do identify a region, such as `9` (South Korea) or `8` (China, Singapore), are still
applied automatically. Where the country has only one daylight saving rule for the value (`1` in
France, `0` in the UK), that country's time zone is used in every season.

```guide
id: time-zone-search
```

> [!SINCE 1.1.16]
> Picking a time zone instead of a fixed per-country offset is available from 1.1.16. The
> dates on which daylight saving time starts and ends are applied automatically.

> [!TIP]
> You can see which time is being sent to the devices right now on the
> **Time sync status** card of
> [Diagnostics › Connection status](manual:diagnostics-status#시간-동기화).

## Updates {#업데이트}

The **Updates** card shows the installed version and the update status, and lets you check for
and install a new version yourself.

- It shows the **Current version**, the **Channel** and when it was **Last checked**. If it has
  never checked, it says **Never checked**.
- **Check now** looks for a new version right away. **Install now** starts installing when there
  is a new version to install. While a check, download or install is running, both buttons are
  off.
- While downloading, a progress bar and `downloaded MB / total MB (percent)` show.
- When something fails, the red text says **at which step · and why** (for example
  `Secure connection (TLS) — certificate expired`), and a smaller line under it gives the server
  address that was contacted and how long it took (ms). If it failed after the version to install
  was already found, **Install now** stays on so you can try again.

### Channel {#채널}

**Channel** chooses which releases this PC receives.

- **Stable** — for regular store PCs; the default.
- **Canary** — gets versions before the general release. Choosing it shows the warning
  *Canary receives pre-release versions. Use it on test PCs only.*

Changing it applies to both the app and the launcher on this PC, and checks again right away. The
**Set by:** line below says where the current channel comes from (**the default** · **this PC's
channel setting** · **the ACC_UPDATE_CHANNEL environment variable**). When the environment variable
pins the channel it cannot be changed here, and the card says so. It also cannot be changed while a
check, download or install is running.

### Check progress and canceling {#확인-진행}

After **Check now** the card shows what is happening (**Contacting the update server… (1/2)**,
**Trying a fallback server (2/2)**, **Verifying the update manifest and its signature…**), the
server being contacted (**Contacting:** …) and **Waiting for a reply: N s**. If the reply takes long,
a note explains how long each request waits. While checking, a **Cancel** button stops that check.

### Automatic checks {#자동-확인}

The program checks for a new version on its own, about 10 seconds after it starts and then every
4 hours. If a check fails, it retries at growing intervals starting at 5 minutes (at most 4
hours).

- A **regular update** is only found, not installed. It starts when you press **Install now**.
- A **forced update** (the installed version is below the minimum version, or the release is
  marked forced) is downloaded and installed without asking. It never restarts the program
  **during a motion file transfer or while a relay is unlocked**, though. The install stays ready,
  the card shows **Restart postponed until these finish: …**, and the program restarts once that
  work is done.

### Required update {#필수-업데이트}

When the release side marks a newer version as **required** for the version you are running, a
banner appears on the card: **A required update is available. Please install it now.**
**Install now** is always on then; if the version to install is not known yet, it checks first and
installs what it finds. The button on the release notes screen turns into an install button too.
While a download or install is running, its progress takes priority and the banner hides for a
moment.

### Updates not set up {#설정-안-됨}

If the card says **Updates not set up** and both buttons are off, updating is switched off in this
program. The reason is shown right below:

- **This build has no update signing key.**
- **The update signing key is not in a valid format.**
- **There is no usable update server address.**

The program itself works normally. Install new versions from the installer yourself, and send a
screenshot of this screen to whoever distributes the program.

### Safe mode and the recovery page {#안전-모드}

If the same version fails to start properly twice in a row, the program enters **safe mode** by
itself. You can also turn it on with the `--safe-mode` option or the `ACC_SAFE_MODE` environment
variable.

- In safe mode, serial auto-connect, the server services and device status polling are not
  started.
- A **recovery page** is shown instead of the normal screen, and it tells you why the last start
  failed.
- When the normal screen is open, the card shows **Running in safe mode — …** with the reason.

Installing a new version starts the failure count again from zero.

### Settings backups {#설정-백업}

Right before an update is installed, the contents of the settings folder are copied to
`backups/<previous version>/`. Only the **last 2 versions** are kept; older ones are deleted. Logs
and the updater's own records are not copied, and files larger than 32 MB are skipped. If a new
version mangles your settings, you can put the files from that folder back by hand.
→ **Open settings folder** in
[Advanced items › Settings file](manual:advanced-settings#설정-파일)

## Startup {#시작프로그램}

The **Startup** card is shown on Windows only; on other systems the card does not appear.

With the **Open at Windows sign-in** switch on, the program opens automatically when you sign in to
Windows (*The app opens automatically when you sign in to this PC. It's on after installing.*). It
opens as a normal window, not minimized and not hidden in the notification area.

- It is on the first time the program runs after installing. Once you turn it off, that choice is
  kept; the program never turns it back on by itself.
- If the switch is on but the app is turned off under **Startup apps** in Windows **Task Manager**,
  a line under the switch says **It's turned off in Task Manager's Startup apps, so it won't open
  automatically. Turn the switch off and on again to allow it.**
- If the setting cannot be read, **Couldn't read the startup setting.** appears and the switch
  cannot be used.
- If it cannot be changed, **Couldn't change the startup setting. The switch shows the actual state
  again.** appears, and the switch goes back to what is really registered.

Uninstalling the program removes the startup registration too. Installing an update inside the app
keeps your choice, on or off.

> [!SINCE 1.1.20]
> Opening at Windows sign-in is available from 1.1.20.

## Release notes {#릴리즈-노트}

The **Release notes · Check for updates** link under the **Updates** card on **Setup › App**, or the version
badge in the title bar, opens the **Release notes** screen.

- The version list is on the left, and that version's changes on the right.
- The version you are running has an **Installed** badge.
- Opening the screen selects the entry for the running version by default.
- **✕** (**Close**) at the top right goes back to the previous screen.

### Check for updates {#업데이트-확인}

Press the **Check for updates** button at the top right of the screen. It is the two buttons of the
[Updates](#업데이트) card combined into one, so it shows the same state.

1. While it checks, it turns into **Checking…**.
2. If you are on the latest version, it turns into **Up to date**.
3. If a new version exists, the button turns into **Install {version}**. Press it and it becomes
   **Downloading…** while the download runs, then **Installing…**.
4. If it fails, it turns into **Update failed**. Hover over it to see the step that failed and
   why; press it again to check again.
5. If updating is switched off, it is off and reads **Updates not set up**. Hover over it to see
   why.

> [!NOTE]
> Apart from this button, the program checks for new versions on its own. See
> [Automatic checks](#자동-확인) for the details.
