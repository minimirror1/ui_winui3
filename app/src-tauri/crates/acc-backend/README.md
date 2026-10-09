# acc-backend

Port of the WinUI backend client: the 20 DTOs the server speaks, the ten REST/SSE endpoints under
`/v1/service`, the power-command SSE subscription with its dual-encoding payloads and 5-second
reconnect, the traffic tap every call reports into, and the pure projections on top
(`Device` → log DTO, object-id resolution, server-vs-local settings comparison).

Source of truth (read-only):
`legacy-winui/AnimatronicsControlCenter/AnimatronicsControlCenter/Core/Backend/*.cs`,
`Core/Utilities/BackendTrafficState.cs`, `Core/Models/BackendTrafficEntry.cs` and
`Infrastructure/Backend{HttpRequest,ServerCatalogClient,MonitoringService,ObjectIdResolver,PowerSseService,TrafficTap}.cs`.

## Modules

| Module | C# origin |
|---|---|
| `dto` | `BackendDtos.cs` — every `[JsonPropertyName]`, including the legacy `store_id` key and camelCase `BackendErrorData` |
| `error` | `BackendSendResult` / `BackendFetchResult<T>`, plus `TransportError` for the caught exception set |
| `config` | the eight `ISettingsService` backend fields the clients read |
| `http` | `BackendHttpRequest.cs` — URL joining, `Uri.EscapeDataString`, both auth headers; plus the transport seam and the shared traffic bookkeeping |
| `traffic` | `BackendTrafficState.cs`, `BackendTrafficEntry.cs`, `BackendTrafficTap.cs` |
| `catalog` | `BackendServerCatalogClient.cs` — the eight store / PC / object CRUD endpoints |
| `monitoring` | `BackendMonitoringService.cs` — `POST /objects/{id}/logs` |
| `mapper` | `BackendDeviceMapper.cs` — `Device` → `BackendObjectLogRequest` |
| `resolver` | `BackendObjectIdResolver.cs` — device id → object id |
| `snapshot` | `BackendServerSnapshot.cs` — the seven records the settings page passes around |
| `compare` | `BackendSettingsComparison.cs` — server-vs-local, Korean messages verbatim |
| `connection_test` | none — new in this port; `docs/server-connection-test-plan.md`'s ten-step diagnostic over the two existing `GET` endpoints |
| `sse` | `BackendPowerSseService.cs` — subscription loop, `data:` parser, dual-encoding reader, `POWER_CTRL` forwarding |

## The endpoints

All ten live under `{BackendBaseUrl}/v1/service`:

| Method | Path | Entry point |
|---|---|---|
| `GET` | `/stores?country_code=` | `catalog::…::get_store_list` |
| `GET` | `/stores/{store_id}/detail` | `catalog::…::get_store_detail` |
| `POST` | `/stores` | `catalog::…::create_store` |
| `PUT` | `/stores/{store_id}` | `catalog::…::update_store` |
| `POST` | `/stores/{store_id}/pcs` | `catalog::…::create_pc` |
| `PUT` | `/stores/{store_id}/pcs/{pc_id}` | `catalog::…::update_pc_metadata` |
| `POST` | `/stores/{store_id}/pcs/{pc_id}/objects` | `catalog::…::create_object` |
| `PUT` | `/objects/{object_id}` | `catalog::…::update_object` |
| `POST` | `/objects/{object_id}/logs` | `monitoring::…::send_object_log` |
| `GET` | `/objects/{object_id}/power` | `sse::…::subscribe_object_power` |

`POST /objects/{id}/logs` is the only way device state reaches the server. `/objects/{id}/power`
is read-only — the SSE subscription — and `docs/backend-rest-smoke-test.md` asserts the log
upload never touches it.

## The transport seam

The network sits behind `HttpTransport` (full body) and `SseTransport` (chunked body), which is
the seam the WinUI tests get for free from `HttpMessageHandler`. Every test in `tests/` drives a
recording fake, so the suite opens no sockets and needs no server; `ReqwestTransport` is the only
implementation that does. Both traits are also implemented for `Arc<T>`, so one transport can be
shared by several clients.

## Behaviour worth knowing

- **Both auth headers, each only when its setting is non-blank.** `Authorization: Bearer {token}`
  from `BackendBearerToken` and `X-API-Key` from `BackendApiKey`, both trimmed. A whitespace-only
  setting sends nothing — `IsNullOrWhiteSpace`, not `IsNullOrEmpty`.
- **The URL is `base.TrimEnd('/') + '/' + path.TrimStart('/')`,** on the *normalised* base, so a
  base of `https://host` and `https://host/` produce the same request. A relative or blank base is
  `"Backend base URL is invalid."` and nothing is sent — not even a traffic entry, because C#
  returns before `StartTraffic`.
- **Path ids go through `Uri.EscapeDataString`,** which .NET Core 2.1 moved to RFC 3986: only
  `A-Za-z0-9-._~` survive, so `!*'()` escape too.
- **Nulls are serialised, never skipped.** `JsonSerializer.Serialize` with no options writes them,
  and the backend reads `"power_consumption":null` — so no DTO field uses `skip_serializing_if`.
- **`BackendErrorData` is camelCase** (`boardId`, `boardType`, `errorCode`) while every sibling DTO
  is snake_case. A server quirk, matched field by field.
- **`store_id` beats `id` on a store detail.** C#'s set-only `LegacyStoreId` init accessor runs
  after the constructor and overwrites when the value is not blank; `dto::StoreDetailRepr`
  reproduces that, and serialisation writes `id` only.
- **Only three motor statuses become backend errors:** `Error`, `Overload`, `Disconnected`. That is
  narrower than `MotorState.IsError` ("anything but `Normal`") so an uninitialised `"Null"` motor is
  not reported.
- **`power_consumption` is always `null`.** The firmware does not measure volt/ampere/watt.
- **SSE payloads are dual-encoded.** The command fields either sit at the top level, or inside a
  `data` member that is itself the command object *serialised again as a JSON string*. An
  `eventType` that is present and is not `COMMAND` (case-insensitively) is ignored; a missing one
  is not. `power_action` is read first, `power_status` second — and a blank `power_action` falls
  through to `power_status`, because C#'s `||` leaves the `out` parameter empty.
- **The SSE loop reconnects every 5 seconds**, logging `"SSE disconnected; reconnecting"` after a
  clean stream end and `"SSE error; reconnecting: …"` after a failure — never both.
  `with_reconnect_delay` shortens it for tests, as the C# test constructor does.
- **One subscription per distinct object id.** Blank mappings are dropped and duplicates collapse,
  so two devices sharing an object id open one stream.
- **The traffic log is a ring of 100 entries** with a 300 ms activity window and a 5-minute online
  window, and `clear_counts` resets the counters while keeping the log.

## Deviations from the C# original

- **`BackendConfig` is a snapshot, not a live `ISettingsService`.** C# re-reads the settings
  service on every call, because the settings page mutates it. Phase 8 owns settings persistence
  and will decide how a live view reaches these clients; until then a client reads the config it
  was constructed with. `BackendConfig::default()` carries the `SettingsService` field
  initialisers except `base_url`, which stays empty rather than hard-coding the production host.
- **`BackendObjectIdResolver` is a function, not a collaborator.** The C# interface exists only to
  make the settings service mockable; it reads nothing but the mapping table, which the config
  already carries.
- **The traffic tap lives here, not in `acc-core`.** `migration-status.md` files it under
  `acc-core`, but every writer is a Phase 7 backend client and nothing else records into it.
- **`TrafficChanged` is a counter.** C# raises an event and the server-monitor page re-reads the
  snapshot; `BackendTrafficTap::change_count` reports how many times it would have fired, and
  pushing that to the frontend is a Tauri event — Phase 9.
- **`ISerialService` is `PowerCommandSink`.** Forwarding a decoded `POWER_CTRL` goes through a
  trait so this crate never depends on `acc-xbee`; Phase 10's wiring picks the direction.
- **`Device.PowerStatus` is an enum,** so `BackendDeviceMapperTests`' `""` and `"UNKNOWN"` rows have
  no counterpart — "anything that is not `ON` is `OFF`" is enforced by the type.
- **A `null` list deserialises to an empty one** for `pcs` and `objects`. C# leaves the property
  null and faults on first use.
- **`BackendPowerSseService::run` owns its tasks.** C# spawns a `Task.Run` per object and drops the
  handles; here a `JoinSet` holds them so cancellation is observable and nothing outlives the call.

## Known gaps, deferred

- **No live smoke test.** Nothing here has spoken to the real server.
  `docs/backend-rest-smoke-test.md` is the procedure to run once an environment and an API key are
  available; `ReqwestTransport` is the only type in the crate with no test coverage.
- **`reqwest` builds without system TLS.** `default-tls` pulls `openssl-sys`, which needs OpenSSL
  headers; the manifest sets `default-features = false` and uses `rustls-tls`, which ships its own
  stack and root store. Dropping the default features also removed the `native-tls` chain from
  `Cargo.lock`.
- **No settings persistence and no keyring.** `BackendConfig` is an input struct, not a settings
  file. The API-key store (`AnimatronicsControlCenter.BackendApi` / `X-API-Key` in Credential
  Manager) and the one-time migration are Phase 8.
- **`OperatingHoursSchedule.FromStoreDetail` is not ported.** `acc-protocol` deferred it here
  because it parses `BackendStoreDetailResponse`, and `BackendStoreOperateTime` plus
  `modified_at` are now available — but it needs `OperatingHoursDay::from_backend` and the
  checksum over the parsed days, which belong with the operating-hours cache in Phase 8.
- **No dashboard sync loop.** `BackendDashboardSyncService` (every
  `BackendSyncIntervalSeconds`, floor 1 — `BackendConfig::effective_sync_interval_seconds` is the
  only piece ported) is a Phase 10 background-task row, as is starting the SSE subscription.
- **No traffic page.** The server-monitor view, its TSV export and the
  `backend://traffic-changed` event are Phase 9 rows; this crate only fills the log.
- **No Tauri commands and no generated TypeScript.** `ts(export)` on the DTOs and the
  `backend_*` command surface are Phase 9.
