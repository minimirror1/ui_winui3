//! REST and SSE client for the Animatronics Control Center backend server, plus the DTOs it
//! speaks and the pure projections built on top of them.
//!
//! Faithful port of `legacy-winui/.../Core/Backend/*.cs` and the five backend services under
//! `legacy-winui/.../Infrastructure/`: `BackendHttpRequest`, `BackendServerCatalogClient`,
//! `BackendMonitoringService`, `BackendObjectIdResolver`, `BackendPowerSseService` and
//! `BackendTrafficTap`.
//!
//! Phase 10 adds the background half: [`dashboard_sync`] (the 5-second object-log loop) and
//! [`services`], which owns the start/stop lifetime of that loop plus [`sse`] behind the "no API
//! key, no backend task" guard of `docs/architecture.md` §10 item 10.
//!
//! A weekly schedule is sent only by the operator-triggered `ops_send_to_device*` commands in the app
//! crate. The one background writer is [`date_override`], which applies and restores the date
//! overrides the operator registered, through the app's one SET_OPERATE_TIME sender.
//! `tests/no_auto_operating_hours_send.rs` guards that with text scans of the workspace sources
//! (which files may build the packet, which functions may call the send path, where background
//! tasks and timers start) — a tripwire for the likely ways it could
//! change, not a call graph or a proof.
//!
//! [`connection_test`] runs the ten-step server diagnostic of
//! `docs/server-connection-test-plan.md` §3 — the one-click "where exactly does the connection
//! break" check behind the Backend Settings page's "서버 연결 테스트" card.
//!
//! Ten endpoints, all under `/v1/service`:
//!
//! | Method | Path | Entry point |
//! |---|---|---|
//! | `GET` | `/stores?country_code=` | [`catalog::BackendServerCatalogClient::get_store_list`] |
//! | `GET` | `/stores/{store_id}/detail` | [`catalog::BackendServerCatalogClient::get_store_detail`] |
//! | `POST` | `/stores` | [`catalog::BackendServerCatalogClient::create_store`] |
//! | `PUT` | `/stores/{store_id}` | [`catalog::BackendServerCatalogClient::update_store`] |
//! | `POST` | `/stores/{store_id}/pcs` | [`catalog::BackendServerCatalogClient::create_pc`] |
//! | `PUT` | `/stores/{store_id}/pcs/{pc_id}` | [`catalog::BackendServerCatalogClient::update_pc_metadata`] |
//! | `POST` | `/stores/{store_id}/pcs/{pc_id}/objects` | [`catalog::BackendServerCatalogClient::create_object`] |
//! | `PUT` | `/objects/{object_id}` | [`catalog::BackendServerCatalogClient::update_object`] |
//! | `POST` | `/objects/{object_id}/logs` | [`monitoring::BackendMonitoringService::send_object_log`] |
//! | `GET` | `/objects/{object_id}/power` | [`sse::BackendPowerSseService::subscribe_object_power`] |
//!
//! The network sits behind [`http::HttpTransport`] and [`http::SseTransport`], which is the same
//! seam the WinUI tests get from `HttpMessageHandler`: every test in `tests/` drives a recording
//! fake, so the suite needs no server and no sockets. [`http::ReqwestTransport`] is the only
//! implementation that opens one.
//!
//! Deviations from the C# original are listed in `README.md`.

#![forbid(unsafe_code)]

pub mod catalog;
pub mod compare;
pub mod config;
pub mod connection_test;
pub mod dashboard_sync;
pub mod date_override;
pub mod dto;
pub mod error;
pub mod http;
pub mod mapper;
pub mod monitoring;
pub mod operating_hours;
pub mod resolver;
pub mod services;
pub mod snapshot;
pub mod sse;
pub mod traffic;

pub use config::BackendConfig;
pub use dashboard_sync::{BackendDashboardSyncService, DeviceRoster};
pub use date_override::{DateOverrideHost, DateOverrideService};
pub use error::{BackendFetchResult, BackendSendResult, TransportError};
pub use http::{HttpMethod, HttpRequest, HttpResponse, HttpTransport, SseTransport};
pub use services::{backend_tasks_allowed, BackendServiceSupervisor, ServiceTask, TaskSpawner};
pub use traffic::{BackendTrafficState, BackendTrafficTap, TrafficTap};
