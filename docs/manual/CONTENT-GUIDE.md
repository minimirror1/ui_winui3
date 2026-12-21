# In-app manual — content contract

The in-app manual (title bar › 매뉴얼, F1, `?` buttons) is bundled Markdown in
`app/src/manual/{ko,en}/*.md`. **Korean is the source of truth**; English is a translation.
Audience: store operators and installers, not developers.

## Files

- One topic per file: `app/src/manual/<lang>/<id>.md`. `<id>` is kebab-case ASCII and is the
  same in `ko/` and `en/` (a test enforces identical topic sets and identical `section`,
  `parent`, `order`, `since`, `screens` per id).
- Images (optional): `app/public/manual/<lang>/<file>.webp`, referenced as
  `![alt](/manual/<lang>/<file>.webp)`. A missing `en` image falls back to `ko`.

## Frontmatter (YAML subset: `key: value`, inline lists `[a, b]`; strings may be quoted)

```yaml
---
id: server-setup                 # required, = file name
title: 매장·서버 연결 설정        # required
section: setup                   # required: operate (일상 운영) | setup (설치·설정) | troubleshoot (문제 해결·진단)
order: 10                        # required integer, sort within section/parent
parent: getting-started          # optional parent topic id (one level of nesting)
summary: 한 줄 요약               # required; shown in the help sheet and search results
since: 1.1.0                     # optional semver X.Y.Z → badge "v1.1.0 이상"
firmware: "보드 펌웨어 지원 필요" # optional; shown as a firmware-requirement note under the title
keywords: [API 키, 인증#api-key]  # optional; 색인 entries; "word#anchor" links to a heading anchor
screens: [setup/server]          # optional; screen keys this topic is the help for (see below)
---
```

## Screen keys (F1 / `?` mapping)

`dashboard`, `setup/connection`, `setup/server`, `setup/hours`, `setup/app`, `setup/wallpaper`, `setup/lan-web`,
`diagnostics/status`, `diagnostics/serial`, `diagnostics/server`,
`device/overview`, `device/power`, `device/files`, `device/inspect`, `release-notes`.
Every key must be claimed by at least one topic (lowest `order` wins when several claim it).

## Body

- Use `##` and `###` headings; they build the per-topic heading TOC. Anchors are generated
  from the heading text (lowercase, spaces → `-`, punctuation removed, Hangul kept), or set
  explicitly with a trailing `{#anchor-id}`.
- Callouts (GitHub style blockquotes):
  `> [!NOTE]`, `> [!TIP]`, `> [!WARNING]`, `> [!SINCE 1.2.0]` (version must be X.Y.Z).
- Tables, ordered/unordered lists, inline code, bold, links. Links to other topics:
  `[text](manual:topic-id)` or `[text](manual:topic-id#anchor)`. Links to a heading in the
  *same* topic: `[text](#anchor)`. All three forms are checked when the manual loads — an
  unknown topic or an anchor that matches no heading in the target topic throws at module load
  (so the tests, and the app, fail). The reader and the help sheet scroll a `#anchor` link in
  place; in the help sheet a `manual:` link to the *same* topic instead closes the sheet and
  opens the full manual at that heading. Leaving a screen unmounts it, so when 설정 › 운영시간 has
  rows that were edited but not yet pushed to the server, the sheet first asks "저장하지 않은 변경이
  있습니다" (이동 / 취소; 취소, Esc or a click outside keeps the sheet open and the edits as they
  were) — for a `manual:` link and for **매뉴얼에서 열기** alike. With nothing unsaved it navigates
  at once, and a `#anchor` link never asks, since it only scrolls. A bare `#anchor` must never
  reach the browser: it would change the URL hash to a route that does not exist and blank the
  window.
- Refer to UI labels exactly as they appear in the Korean UI (e.g. **설정 › 매장/서버**).
- Do not document features that do not exist. Mark firmware-dependent behaviour with
  `firmware:` and/or a `> [!WARNING]` callout.
