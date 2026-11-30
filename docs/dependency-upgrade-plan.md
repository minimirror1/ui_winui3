# Frontend dependency upgrade plan (app/)

Status: plan written 2026-12-01 (T-19 cycle 21A). Step 1 done in the same cycle. Steps 1b and 3 done in T-19
cycle 22A. Steps 2 and 4 still open.
Scope: `app/package.json` / `app/pnpm-lock.yaml` only. No Rust crates.

## Current state (before step 1)

`pnpm audit --prod`: **1 high, 3 moderate**. Full `pnpm audit`: **3 critical, 3 high, 14 moderate, 1 low**.

| Package | Range in package.json | Installed | Kind |
|---|---|---|---|
| zod | ^3.23.8 | 3.25.76 | dependency (unused, see step 1) |
| i18next / react-i18next | ^23.15.0 / ^15.1.0 | 23.16.8 / 15.7.4 | dependency |
| react-router / react-router-dom | ^6.27.0 / 6.30.6 | 6.30.6 / 6.30.6 | dependency |
| vite | ^5.4.10 | 5.4.21 | dev |
| vitest | ^2.1.4 | 2.1.9 (pulls tinypool 1.1.1, @vitest/mocker 2.1.9, vite-node 2.1.9) | dev |
| @vitejs/plugin-react | ^4.3.3 | 4.7.0 | dev |
| @tailwindcss/vite | ^4.0.0 | 4.3.3 | dev |
| jsdom | ^25.0.1 | 25.0.1 | dev (vitest env) |
| typescript-eslint | ^8.11.0 | 8.71.0 | dev |

Other facts used below: React 18.3.1, TypeScript 5.9.3, Node v24 locally. No coverage provider is installed
or configured. No `vite-plugin-*` packages besides `@vitejs/plugin-react` and `@tailwindcss/vite`.

### Shipped vs dev-only

The Tauri bundle ships only what Vite puts into `dist/`, which is code reachable from `src/main.tsx`.
Advisories in **dev tooling** (vite, vitest, tinypool, @vitest/mocker, esbuild, source-map-js, minimatch) do
**not** ship to operators. They still matter on developer machines: the Vite dev server (port 1420, and
`TAURI_DEV_HOST` turns on LAN exposure) and the Vitest worker/mock server can be reached by other local
processes or, through the esbuild CORS issue, by a web page open in the developer's browser. **Shipped**
advisories (react-router, i18next) do reach the bundle. In practice they are hard to exploit here: the app uses
HashRouter with no data router, and its i18next resources come only from bundled JSON. They still need fixing.

### Advisory → fix map (from `pnpm audit --json`)

| Sev | Module | Advisory | Fixed in | Pulled by | Step |
|---|---|---|---|---|---|
| high | zod | GHSA-mrhx-c7xc-m3w5 (memory exhaustion on oversized constrained collections) | ≥4.6.6 | direct | 1 |
| critical | vitest | GHSA-5xrq-8626-4rwp (UI server file read/exec) | ≥3.2.6 | direct | 2 |
| critical | tinypool | GHSA-5gmw-xhrv-c9v3, GHSA-85c8-ppgw-ccpr (prototype-pollution → RCE) | ≥2.1.2 | vitest | 2 |
| moderate | vitest, @vitest/mocker | GHSA-82fw-gwwq-j7x9 (mocker path traversal) | **≥4.1.11** | vitest | 2 |
| moderate | @vitest/mocker | GHSA-qxg6-89mg-rqv8 (unauth mock registration) | **≥4.1.12** | vitest | 2 |
| high | vite | GHSA-587h-7wmj-h5pm (launch-editor existsSync bypass, Windows) | ≥6.4.4 | direct, plugin-react, tailwind, vitest | 2 |
| moderate | vite | GHSA-4w7w-66w2-5vf9, GHSA-v6wh-96g9-6wx3, GHSA-fx2h-pf6j-xcff, GHSA-698v-4r3x-3vcv, GHSA-r825-w8mm-5pxw, GHSA-rq7h-c2jc-7f22 | ≥6.4.4 | same | 2 |
| low | vite | GHSA-9jrq-w75r-8gcw | ≥6.4.4 | same | 2 |
| moderate | esbuild 0.21.5 | GHSA-67mh-4wv8-2f99 (dev-server CORS) | ≥0.25.0 | vite 5.4.21 (all 5 paths go through vite) | 2 (transitive) |
| high | source-map-js 1.2.1 | GHSA-68fv-2mgg-jv7q (indexed source map DoS) | ≥1.2.2 | postcss←vite, @tailwindcss/node←@tailwindcss/vite | 2 (or lockfile refresh) |
| moderate | minimatch 10.2.6 | GHSA-g3hv-75wg-m249 (globparts amplification) | ≥11.0.1 | **typescript-eslint** → @typescript-eslint/typescript-estree (not vite/vitest) | 2b |
| moderate | react-router | GHSA-wrjc-x8rr-h8h6 (backslash open redirect in Link/useNavigate) | ≥7.18.0 | direct (+ via react-router-dom) | 4 |
| moderate | react-router | GHSA-337j-9hxr-rhxg (constructor injection in deserializeErrors, data routers) | ≥7.18.0 | direct | 4 |
| moderate | i18next | GHSA-6jcc-5g8w-32mx (deepExtend prototype corruption) | ≥26.3.4 | direct | 3 |

No CVE IDs are attached to these advisories in the audit output, so GHSA IDs are the canonical references.

**Key finding for step 2:** vitest 3 is **not enough**. It clears the critical GHSA-5xrq (≥3.2.6), but the two
@vitest/mocker moderates are fixed only in vitest **≥4.1.12**, and the tinypool fix needs tinypool ≥2.1.2.
vitest 3.x still uses tinypool 1.x (verify with `pnpm why tinypool` after the bump). Clearing all vitest
advisories means going to **vitest 4.1.12+**, which also needs vite ≥6.

## Ordered steps

Each step is a separate commit containing only `app/package.json` + `app/pnpm-lock.yaml` plus whatever source
or config changes the step needs. **Rollback** for every step: `git revert <commit>` followed by
`pnpm install --frozen-lockfile` (the lockfile is part of the commit, so reverting restores the exact old tree).

**Common gates** (all from `app/`): `pnpm typecheck`, `pnpm lint` (0 problems), `pnpm test` (full; baseline
231 files / 3474 tests), `pnpm build` (compare bundle size against the 1,444.38 kB / gzip 521.41 kB baseline),
`pnpm audit --prod` and `pnpm audit` (counts must not rise). After building, restore `tsconfig.tsbuildinfo` with
`git checkout`. Step-specific gates are listed under each step.

### Step 1: zod (DONE in 21A, removed)

- **Verdict: unused.** No import, `require` or dynamic `import()` of zod anywhere in `app/src` (231 test files
  included), `app/vite.config.ts`, `app/eslint.config.js`, `scripts/`, Tauri config, or the generated
  `app/src/ipc` mirrors. The search used `rg --no-ignore`, excluding node_modules, target and the lockfile. Only
  `app/package.json` and the *planning prose* in `docs/migration-plan.md` / `docs/xaml-inventory.md` mention it.
  `pnpm why zod` shows only the app itself, so nothing else depends on it. The production bundle contains no zod
  code (`rg zod app/dist` finds nothing).
- Action: `pnpm remove zod`. Effort: 5 min. Risk: none.
- Result: package.json −1 line, lockfile −8 lines. The build output is byte-identical (same chunk hashes).
  Audits: prod 1H/3M → 0H/3M, full 3C/3H/14M/1L → 3C/2H/14M/1L.
- Follow-up: react-hook-form and the direct react-router entry were removed in step 1b.

### Step 1b: react-hook-form + direct react-router (DONE in 22A, removed)

- **Verdict: both unused.** `rg --no-ignore` over `app/` (excluding node_modules, dist, the lockfile and `*.md`)
  finds `react-hook-form` and bare `"react-router"` / `'react-router'` / `react-router/…` only in
  `app/package.json`. No `vi.mock("react-router"…)`, config or script uses them. All router code imports
  `react-router-dom`.
- `pnpm why react-router` before: 6.30.6, required by the app directly and by react-router-dom 6.30.6. After:
  6.30.6, required only by react-router-dom. **The resolved version did not change** ("Found 1 version").
- Action: `pnpm remove react-hook-form react-router`. Result: package.json −2 lines, lockfile −22 lines.
- Gates: typecheck OK, lint 0, `pnpm test` 233 files / 3486 tests pass, build OK. **The main chunk is
  byte-identical** (`index-DKqK_QHt.js` 1,445.43 kB / gzip 521.48 kB, dist 1,894,057 bytes before and after).
- Audits did not change: prod 3 moderate, full 3C/2H/14M/1L. The react-router advisories still come through
  react-router-dom (step 4).

### Step 2: vite 5 → 6.4.4+ and vitest 2 → 4.1.12+ (dev-only)

Clears: 3 critical, 2 high, 11 moderate, 1 low. Not allowed this cycle (no vite/vitest majors).

- **Repo usage** (`app/vite.config.ts`, one file that is both the vite and vitest config, through
  `defineConfig` from `vitest/config`): plugins `react()` + `tailwindcss()`, `resolve.alias "@"`,
  `clearScreen`, `server.{port 1420, strictPort, host, hmr, watch.ignored}`, and
  `test.{environment "jsdom", globals, setupFiles}`. No `css`, `build`, `optimizeDeps`, `ssr`, `pool`,
  `coverage` or `workspace` options, so the vite 6 config surface touched is minimal.
- **Tests:** 231 files. They use `vi.mock` ×162, `vi.fn` ×535, `vi.useFakeTimers` ×42, `vi.spyOn` ×32,
  `importOriginal` ×14, `vi.hoisted` ×2, `vi.importActual` ×1 and `vi.stubGlobal` ×1. `globals: true` is relied
  on.
- **Order:**
  - 2a: vite ^6.4.4 + @vitejs/plugin-react (version with a vite 6 peer) + confirm the @tailwindcss/vite peer
    accepts vite 6, then vitest ^3.2.6 as the first hop (vitest 3 supports vite 5/6). This clears vite, esbuild,
    and vitest critical GHSA-5xrq.
  - 2b: vitest ^4.1.12. Re-check mock hoisting, `importOriginal` typing and fake-timer defaults (vitest 4
    changed `vi.fn`/spy internals and mock reset semantics), plus jsdom env options. Bump jsdom only if vitest 4
    requires it.
  - 2c: typescript-eslint bump so `@typescript-eslint/typescript-estree` pulls minimatch ≥11.0.1, or a
    `pnpm.overrides` for minimatch if upstream lags.
  - source-map-js 1.2.2 is semver-compatible with what postcss and @tailwindcss/node request, so 2a's lockfile
    churn (or `pnpm update source-map-js`) should pick it up. Verify with `pnpm why source-map-js`.
- **Extra gates:** `pnpm dev` starts on 1420 and HMR works; `pnpm tauri dev` smoke on a machine that can build
  the app crate (it can't build in this sandbox); the headless-Chrome screenshot harness runs against the Vite
  web preview without visual diffs; the test count stays at 3474.
- Effort: 2a 0.5–1 day, 2b 0.5–1 day (test-suite fallout is the unknown), 2c 1 h. Risk: medium (dev-only, but
  the test suite is large and depends on mocks).

#### Step 2 trial (c26a, throwaway worktree at 04800b6, NOT applied to the main tree)

Done in a detached `/tmp` worktree (removed afterwards) with `pnpm install --frozen-lockfile` and then
`pnpm add -D`. package.json, the lockfile and src in the main tree are unchanged. pnpm 12.8.1.

**Versions**

| | baseline | variant A (2a) | variant B (2a+2b) |
|---|---|---|---|
| vite | 5.4.21 | 6.4.6 | 6.4.6 |
| vitest | 2.1.9 | 3.2.7 | 4.1.12 |
| @vitejs/plugin-react | 4.7.0 | 4.7.0 (unchanged; peer already accepts vite 4–7) | 4.7.0 |
| @tailwindcss/vite | 4.3.3 | 4.3.3 (unchanged; peer accepts vite 6) | 4.3.3 |
| jsdom | 25.0.1 | 25.0.1 | 25.0.1 (vitest 4 did not need a bump) |
| esbuild (via vite) | 0.21.x | 0.25.12 | 0.25.12 |

Do not take the latest `@vitejs/plugin-react` (it needs `vite ^8`). Stay on 4.7.x for vite 6. There are no
`@vitest/*` plugins (coverage, ui) to bump.

**Results**

| check | baseline | variant A (vite 6 + vitest 3.2) | variant B (vite 6 + vitest 4.1) |
|---|---|---|---|
| `pnpm typecheck` | 0 errors | 2× TS2769 in `vite.config.ts` until `pnpm dedupe`, then 0 | 0 |
| `pnpm lint` | 0 | 0 | 0 |
| `pnpm test` | 235 files / 3508 passed, 72 s | 1 failed / 3507 passed, 80 s; after 1 fix, 3508/3508 | full run: 1 timeout + 3 files whose workers never started (load); those 4 files rerun alone: 18/18. 146 s |
| `pnpm build` main chunk | 1,468.41 kB (gzip 529.68 kB) | 1,743.74 kB (gzip 531.07 kB) | not re-run (vitest does not affect the build) |

**Breakage by cause**

| cause | count | fix |
|---|---|---|
| Lockfile peer split: `pnpm add` left vitest 3.2.7 (and `@vitest/mocker`, `vite-node`) resolved against the old vite 5.4.21, so the `vitest/config` `defineConfig` types clashed with vite 6 plugin types (TS2769 ×2) | 1 | `pnpm dedupe`, so only vite 6.4.6 remains. Not a code change. Check with `pnpm why vite` → "Found 1 version". |
| Fake timers: vitest 3 fakes `performance` by default, so `serialMonitorStore.burst.test.ts` measured fake time in its 1 s budget (got 2100 ms of advanced fake time). Fails in isolation too. | 1 test, 1 file (only file that uses `performance.now` in tests) | Capture `performance.now.bind(performance)` before `vi.useFakeTimers()` (3-line change), or pass an explicit `toFake`. |
| vi.mock hoisting/factory, `vi.fn` Mock generic typing, jsdom env, snapshot format, `workspace`/`poolOptions`, reporters | 0 | none. The config uses none of the removed options; typecheck stayed clean on 3.2 and 4.1. |
| vitest 4 only: "Failed to start forks worker … Timeout waiting for worker to respond" ×3 and one 5 s test timeout (`TimeSyncCard`) | 0 real (all 4 files pass alone) | none needed. The box was loaded. vitest 4 wall time was about 2× (import phase 326 s cumulative), so check again on an idle machine/CI before deciding if `testTimeout` or `pool` settings need tuning. |

The 30 % raw growth in the vite 6 main chunk, with gzip nearly flat (+0.3 %), points to output formatting or
comments (esbuild 0.25) rather than new code. Look at it before shipping step 2. The build is shipped, even
though step 2 is dev-only for audit purposes.

**Full `pnpm audit`**

| | critical | high | moderate | low |
|---|---|---|---|---|
| baseline | 3 (vitest GHSA-5xrq-8626-4rwp; tinypool GHSA-5gmw-xhrv-c9v3, GHSA-85c8-ppgw-ccpr) | 2 (vite GHSA-587h-7wmj-h5pm; source-map-js GHSA-68fv-2mgg-jv7q) | 11 | 1 |
| variant A (vitest 3.2.7) | **2**: tinypool 1.1.1, both advisories (vitest 3 still uses tinypool 1.x) | 1 (source-map-js 1.2.1) | 4 (vitest + @vitest/mocker GHSA-82fw-gwwq-j7x9, @vitest/mocker GHSA-qxg6-89mg-rqv8, minimatch GHSA-g3hv-75wg-m249) | 0 |
| variant B (vitest 4.1.12) | 0 | 1 (source-map-js 1.2.1) | 1 (minimatch 10.2.6) | 0 |
| variant B + `pnpm update source-map-js` (→ 1.3.0) | 0 | 0 | 1 (minimatch, step 2c) | 0 |

Variant A clears vite, esbuild and the vitest critical GHSA-5xrq. It does **not** clear the tinypool criticals
or the @vitest/mocker moderates, so vitest ≥4.1.12 is required. `pnpm add` alone does not move source-map-js:
run `pnpm update source-map-js` explicitly (correcting the line above). minimatch 10.2.6 comes from
`@typescript-eslint/typescript-estree` 8.71.0 and is left for step 2c.

**Recommendation:** do 2a and 2b as one change, going straight to vite ^6.4.4 + vitest ^4.1.12 (3.2 is only an
intermediate step and leaves 2 criticals). Then run `pnpm dedupe` + `pnpm update source-map-js`, and add the
one `performance` fake-timer fix. Effort: about 0.5 day including the dev-server/HMR, harness and
`tauri dev` gates and the chunk-size check, down from 1–2 days, because the suite needed one mechanical fix.
After this, the only remaining full-audit item is minimatch (2c, about 1 h).

### Step 3: i18next 23 → 26.3.4+ with react-i18next (DONE in 22A)

Clears 1 moderate (shipped).

- **Result:** i18next `^23.15.0` (23.16.8) → `^26.7.2` (26.7.2), react-i18next `^15.1.0` (15.7.4) → `^17.1.13`
  (17.1.13). **No source changes were needed.** The only addition is `src/i18n/runtime.test.ts`.
- **Version choice (registry facts, 2026-12-01):** the latest i18next is 27.2.10, and react-i18next 18.x needs
  `i18next >= 27.0.0`. This step stays on the 26 line that the plan targets, which avoids a fourth major. The
  latest 26.x is 26.7.2 (the advisory fix is 26.3.4). react-i18next peers: 16.6.0 needs `>= 25.6.2`, 17.0.0
  `>= 25.10.10`, and 17.0.8 through 17.1.13 `>= 26.2.0` (react `>= 16.8.0`, typescript `^5 || ^6 || ^7`). So
  17.1.13 is the newest react-i18next for i18next 26. Moving to 27 / react-i18next 18 is a separate, optional
  step: it clears no advisory.
- **Breaking changes checked** (the upstream CHANGELOG.md files; the npm tarballs ship none):
  - v24: old JSON formats and the v1 API removed (plurals here already use `_one`/`_other`; ko/zh use the same
    text for both forms), Intl mandatory, `initImmediate`→`initAsync` (not set), TS 4 dropped (repo uses 5.9).
  - v25: `changeLanguage` ordering fix plus best-match lookup. The app only passes exact `ko`/`en`/`zh`.
  - v26: removed `initImmediate`, legacy `interpolation.format`, `showSupportNotice` and
    `simplifyPluralSuffix`. None of these are used. The init sets only `resources`/`lng`/`fallbackLng`/
    `keySeparator`/`nsSeparator`/`interpolation.escapeValue`.
  - 26.3.4: the `deepExtend` fix (GHSA-6jcc). The app never calls `addResourceBundle`.
  - react-i18next 16.0.0 only bumps its i18next dependency. 17.0.0 changes the auto-generated `<Trans>` keys for
    `transKeepBasicHtmlNodesFor`, and the app has no `<Trans>` usage.
  - Typing: there is no `CustomTypeOptions` augmentation. The 4 `import type { TFunction } from "i18next"`
    sites and the `getFixedT` uses in `src/manual/render.ts` typecheck unchanged.
- **Behaviour check:** `src/i18n/runtime.test.ts` checks synchronous init and `getFixedT` rendering of
  `StopAll_ButtonCount` (count 1/2/3, ko/en/zh), `StatusBar_Connected{Port,Title}` interpolation with no HTML
  escaping, and ko fallback for a missing key. It passes on **both** 23.16.8 and 26.7.2 (run against the step-1b
  lockfile, then restored), so the rendered strings are the same.
- **Gates:** typecheck OK, lint 0, `pnpm test` 234 files / 3489 tests pass (3486 + 3 new), build OK. Main chunk
  1,445.43 → 1,451.11 kB (+5.68 kB), gzip 521.48 → 523.35 kB (+1.87 kB), dist 1,894,057 → 1,899,738 bytes.
- **Audits:** prod 3 moderate → **2 moderate** (react-router ×2 left). Full 3C/2H/14M/1L → 3C/2H/13M/1L.
- Not done here: the language-switch harness smoke and the Rust drift test (no Rust was touched). The existing
  `src/i18n/i18n.test.tsx` already covers ko→en→zh switching, `<html lang>` and persistence.

Original plan notes:

- **Repo usage:** a single init in `app/src/i18n/index.ts` with
  `use(initReactI18next).init({ resources (ko/en/zh bundled JSON), lng, fallbackLng: "ko", keySeparator: false,
  nsSeparator: false, interpolation: { escapeValue: false } })`, plus `i18n.on("languageChanged")`. There is no
  `compatibilityJSON`, `initImmediate` or backend plugin. Plurals already use the v4 JSON format
  (`_one`/`_other`, 4 keys per locale, only `StopAll_*Count`). 109 non-test files use
  `useTranslation`/`Trans`, there are about 1,100 `t()` calls, and direct `i18n.t/language/changeLanguage/
  getFixedT/on` calls appear in shell/stores code. 5 files import from `"i18next"` directly.
- **Breaking-change checklist:** read the v24, v25 and v26 changelogs. v24 dropped the old compatibilityJSON
  formats (not used here) and renamed `initImmediate` → `initAsync` (not set here). Check whether `init()` with
  inline resources stays synchronous so the first render is not untranslated (boot relies on that), check the
  typing changes for `t` return types (TS 5.9 is fine), and check `getFixedT` signature changes. Bump
  react-i18next to the major whose peer range includes i18next 26 and check `useTranslation` / `Trans` API
  notes.
- **Extra gates:** the guard tests in `src/test` (ko 해요체, a11y literals, locale-format) and the Rust drift test
  pass; language switching ko→en→zh in the harness updates `<html lang>` and persists; the StopAll plural renders
  "1 device" / "2 devices".
- Effort: 0.5 day. Risk: low–medium (wide usage, narrow config).

### Step 4: react-router 6 → 7.18+

Clears 2 moderate (shipped). GHSA-337j applies only to data routers, which this app does not use.

- **Repo usage:** declarative mode only. There is one `<HashRouter>` in `app/src/App.tsx` with `<Routes>/<Route>`
  (a catch-all `path="*"` → `<Navigate to="/dashboard">`, no nested splat descendants). There is no
  `createBrowserRouter`/`RouterProvider`, loaders, actions or `useBlocker`. The "loader" grep hits are comments.
  72 files import from `"react-router-dom"`. Symbol counts, tests included: `MemoryRouter` ~300 (tests),
  `Route` 70, `Link` 61, `useNavigate` 51, `useLocation` 48, `Routes` 48, `Navigate` 13, `NavLink` 10,
  `useParams` 8, `useSearchParams` 6, `Outlet` 4.
- **Order:**
  - 4a, still on v6: enable `future={{ v7_startTransition: true, v7_relativeSplatPath: true }}` on
    `<HashRouter>` and on the test `MemoryRouter`s (or a shared test wrapper) and run all gates. This isolates
    behaviour changes: startTransition-wrapped state updates can affect tests that assert synchronously after
    `navigate()`. relativeSplatPath matters only for relative links inside splat routes, and there are none.
  - 4b: bump to `react-router@^7.18`. v7 merges `react-router-dom` into `react-router`, so codemod the 72
    imports `react-router-dom` → `react-router`, add `react-router` back as a direct dependency (removed in
    step 1b) and remove `react-router-dom`, and update the 14
    `importOriginal<typeof import("react-router-dom")>` test mocks. HashRouter and MemoryRouter still exist in v7
    declarative mode. React 18 is supported.
- **Extra gates:** a harness navigation smoke over every top-level route, title-bar/sidebar NavLink active
  states, the device-detail `?tab=` search-param route, and the manual same-page anchor handling
  (`src/manual/samePageAnchor.ts` depends on HashRouter semantics).
- Effort: 4a 2 h, 4b 0.5 day. Risk: medium (wide import surface, mechanical).

#### Step 4a result (DONE in T-19 cycle 23A, react-router-dom still 6.30.6)

- **Which flags apply.** In react-router 6.30.6, `logV6DeprecationWarnings(renderFuture, routerFuture)` gets
  `routerFuture` only from `RouterProvider`. Component routers (`HashRouter`, `MemoryRouter`, `BrowserRouter`)
  pass `future` alone, so they warn only about **`v7_startTransition`** and **`v7_relativeSplatPath`**.
  `v7_fetcherPersist`, `v7_normalizeFormMethod`, `v7_partialHydration` and `v7_skipActionErrorRevalidation` are
  data-router-only, and the component `FutureConfig` type does not include them.
- **Both flags are on.** They live in one constant, `app/src/routerFuture.ts` (`ROUTER_FUTURE`). `App.tsx`
  passes it to `<HashRouter future={ROUTER_FUTURE}>`. A codemod added `future={ROUTER_FUTURE}` and one import to
  every test `<MemoryRouter>`: 132 sites in 37 files, with no other changes in those files.
- **Affected sites: none change behaviour.** Every `to=`/`navigate()` target in app code is absolute (`"/…"`,
  `WIZARD_PATH`, `item.to` lists, `searchHitPath`, `-1`, `location.pathname`). The only splat route is the
  catch-all `*` → `<Navigate to="/dashboard">`, which is also absolute. The test `path="*"` routes (6 files) only
  render location probes. The app has no `lazy`/`Suspense`, and no click-then-assert test needed `act`/`await`
  changes after `v7_startTransition`.
- **Tests:** `app/src/routes/router.flags.test.tsx` (6 tests) covers: no Future Flag Warning from App's
  HashRouter; the constant's value; unknown hash → `#/dashboard`; sidebar navigation between top-level routes;
  a relative `<Link to="child">` inside `files/*` resolving to `/files/a/child`; and synchronous
  Link/useNavigate/back. With flags off, 3 of them failed (2 warnings logged, empty constant, splat link →
  `/files/child`). With flags on, all 6 pass.
- **Warnings in the full `pnpm test` run:** 76 before (2 × 38 files) → **0** after. Tests: 3490 → 3496, all passing.
- **Remaining 4b work:** unchanged from the list above. Also, `FutureConfig` is imported from `react-router-dom` in
  `routerFuture.ts`. In v7 both flags are the default and the `future` prop no longer takes them, so 4b should
  delete `routerFuture.ts` and remove the 134 `future={ROUTER_FUTURE}` props (or keep an empty constant for one
  release and then drop it).

#### Step 4b result (DONE in T-19 cycle 24A, react-router 7.18.7)

- **Version:** `react-router` **7.18.7**, pinned exact like the old entry. It is the newest 7.x on the registry
  (the 8.x line needs React ≥19.2.7). Its peer range is React ≥18, so React 18.3 stays. `react-router-dom` is
  removed and has 0 imports.
- **Mechanical edits (74 files under `app/src`):** 74 `from "react-router-dom"` imports → `"react-router"`.
  10 `vi.mock("react-router-dom", …)`/`importOriginal<typeof import("react-router-dom")>` lines were swapped,
  and the mocks still spread `importOriginal()`. `app/src/routerFuture.ts` was deleted, along with 135
  `future={ROUTER_FUTURE}` props (App's HashRouter + 132 test MemoryRouters + 2 in the flags test) and 39 imports.
  HashRouter/MemoryRouter/Link/NavLink/hooks are all exported from `"react-router"`, so nothing needed
  `react-router/dom`.
- **Non-mechanical:** only `src/routes/router.flags.test.tsx`, which now holds v7-default regression tests
  (5 tests, no flags): App's HashRouter logs no "React Router" warning, an unknown hash → `#/dashboard`, sidebar
  navigation, relative splat link → `/files/a/child`, and synchronous Link/navigate/back. The test of the
  constant's value went away with the constant. The `navigate()` Promise return type needed no lint/type fixes.
  Behaviour changes: none.
- **Gates:** typecheck OK, lint 0, build OK. `pnpm test` had 235 files / 3499 tests: 3496 pass and 3 fail, all
  in `src/routes/dashboard/OperatingHoursSummary.test.tsx` (the "어제 18:02" date label). The same 3 also fail on
  an unmodified 15bbb88 worktree, so the router change did not cause them. The run logged no
  "React Router"/startTransition warnings. It logged 201 act() warnings, the same number and per-component
  breakdown as the 15bbb88 run (3500 tests there, 1 more because of the removed constant test).
- **Numbers** (baseline from a clean 15bbb88 worktree build): main chunk 1,451.52 → 1,468.09 kB (+16.57 kB),
  gzip 523.59 → 529.56 kB (+5.97 kB), dist 1,899,469 → 1,916,046 bytes. `pnpm audit --prod` 2 moderate → **0**.
  Full audit 3C/2H/13M/1L → **3C/2H/11M/1L**.
- **Remaining:** step 2 (vite/vitest, dev-only) for the rest of the full audit. The harness navigation smoke
  from the 4b extra gates was not run here.

## Expected end state

After steps 1–4: `pnpm audit --prod` → 0. Full `pnpm audit` → 0, provided step 2 reaches vitest ≥4.1.12 and
tinypool ≥2.1.2 (or vitest 4 has dropped tinypool) and step 2c clears minimatch.
