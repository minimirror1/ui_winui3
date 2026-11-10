---
id: app-settings
title: App settings, updates and release notes
section: setup
order: 40
summary: Change the theme, language, country and time zone, check for and install updates, and read the version history.
keywords: [app settings, theme#화면-모드, color mode#화면-모드, dark, light, language#언어, country code#국가시간대, time zone#국가시간대, DST#국가시간대, update#업데이트, automatic update#자동-확인, required update#필수-업데이트, updates not set up#설정-안-됨, safe mode#안전-모드, recovery page#안전-모드, settings backup#설정-백업, release notes#릴리즈-노트, version#릴리즈-노트]
screens: [setup/app, release-notes]
---

# App settings, updates and release notes

**Setup › App** is the screen for the program's own settings.
It has three cards, **App Settings**, **Country & time zone** and **Updates**, plus a link to the
release notes.

## App Settings {#앱-설정}

### Theme {#화면-모드}

*Choose the app color mode*

- **Use Windows setting** — follows the Windows light/dark setting.
- **Light**
- **Dark**

The colors change as soon as you pick one, and then the **Restart the app?** dialog appears.

> **The theme has been saved. Restart the app to apply it completely to every window and
> surface.**

**Restart now** restarts the program. **Later** keeps using it as it is.
If the automatic restart fails you get the **Restart unavailable** dialog — restart by hand.

> [!SINCE 1.1.9]
> Choosing a theme exists from 1.1.9.

### Language {#언어}

Pick **한국어** or **English**. It changes immediately and is kept for the next run.

## Country & time zone {#국가시간대}

These values are used to build the time sent to the devices.

- **Country Code** — *2-letter ISO 3166-1 country code (e.g. KR) — type a code or name and pick
  from the list*. Type a code (it is upper-cased automatically) or part of a country name and
  pick from the suggestions; every ISO 3166-1 country is on the list. A code that is not on the
  list shows an error and is not saved. A listed code is saved when you pick it or when the
  field loses focus, and the first time zone of that country is selected along with it (when
  the **Time Zone** list has one).
- **Time Zone** — pick it from the list. Each entry reads **country code · country name · current
  offset** (for example `KR 대한민국 +09:00`). The offset is for today's date, so it shifts with
  daylight saving time. Picking one also changes the country code to match.

> [!SINCE 1.1.16]
> Picking by time zone instead of a fixed per-country offset is how it works from 1.1.16. The
> dates on which daylight saving time starts and ends are applied automatically.

> [!TIP]
> You can see which time is being sent to the devices right now on the
> **Time Synchronization** card of
> [Diagnostics › Connection status](manual:diagnostics-status#시간-동기화).

## Updates {#업데이트}

The **Updates** card shows the installed version and the update status, and lets you check for
and install a new version yourself.

- It shows the **Current version**, the **Channel** and when it was **Last checked**. If it has
  never checked, it says **Never checked**.
- **Check now** looks for a new version right away. **Install now** starts installing when there
  is a new version to install. While a check, download or install is running, both buttons are
  off.
- A progress bar shows while the download runs.
- When something fails, the red text says **at which step · and why** (for example
  `Secure connection (TLS) — certificate expired`), and a smaller line under it gives the server
  address that was contacted and how long it took (ms). If it failed after the version to install
  was already found, **Install now** stays on so you can try again.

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

The program itself works normally. Install new versions from the installer yourself, and tell
whoever distributes the program (a screenshot of this card helps).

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

## Release notes {#릴리즈-노트}

The **Release notes · Check for updates** link at the bottom of **Setup › App**, or the version
badge in the title bar, opens the **Release Notes** screen.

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
