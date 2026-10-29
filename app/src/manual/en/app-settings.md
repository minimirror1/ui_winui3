---
id: app-settings
title: App settings and release notes
section: setup
order: 40
summary: Change the theme, language, country and time zone, and check the version history and updates.
keywords: [app settings, theme#화면-모드, color mode#화면-모드, dark, light, language#언어, country code#국가시간대, time zone#국가시간대, DST#국가시간대, release notes#릴리즈-노트, update#릴리즈-노트, version#릴리즈-노트]
screens: [setup/app, release-notes]
---

# App settings and release notes

**Setup › App** is the screen for the program's own display settings.
It has two cards, **App Settings** and **Country & time zone**, plus a link to the release notes.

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

## Release notes {#릴리즈-노트}

The **Release notes · Check for updates** link at the bottom of **Setup › App**, or the version
badge in the title bar, opens the **Release Notes** screen.

- The version list is on the left, and that version's changes on the right.
- The version you are running has an **Installed** badge.
- Opening the screen selects the entry for the running version by default.
- **✕** (**Close**) at the top right goes back to the previous screen.

### Check for updates {#업데이트-확인}

Press the **Check for updates** button at the top right of the screen.

1. While it checks, it turns into **Checking…**.
2. If you are on the latest version, it turns into **Up to date**.
3. If a new version exists, the button turns into **Install {version}**. Press it and it becomes
   **Installing…** while the install runs.
4. If the check fails, it turns into **Update check failed**.

> [!NOTE]
> Updates are only checked when you press this button. Nothing is checked periodically on its own.
