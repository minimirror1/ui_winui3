//! Port of `legacy-winui/.../Infrastructure/BackendMonitoringService.cs`.

use std::sync::Arc;

use acc_core::Device;

use crate::config::BackendConfig;
use crate::error::BackendSendResult;
use crate::http::{escape_data_string, json_body, BackendHttpClient, HttpMethod, HttpTransport};
use crate::mapper::create_object_log;
use crate::resolver::resolve_object_id;
use crate::traffic::TrafficTap;

/// `BackendMonitoringService` — uploads one device's state as an object log.
pub struct BackendMonitoringService<T> {
    http: BackendHttpClient<T>,
}

impl<T: HttpTransport> BackendMonitoringService<T> {
    /// `new BackendMonitoringService(httpClient, settingsService, objectIdResolver, trafficTap)`.
    ///
    /// The C# `IBackendObjectIdResolver` only ever reads the settings' mapping table, which the
    /// config already carries, so the port resolves inline instead of taking a collaborator.
    pub fn new(
        transport: T,
        config: BackendConfig,
        traffic_tap: Option<Arc<dyn TrafficTap>>,
    ) -> Self {
        Self {
            http: BackendHttpClient::new(transport, config, traffic_tap),
        }
    }

    /// `SendObjectLogAsync` — `POST /v1/service/objects/{object_id}/logs`.
    ///
    /// Both guards return before any request goes out, which is what keeps a disabled or unmapped
    /// device from producing traffic. Note the endpoint: `/logs`, never `/power` — `/power` is the
    /// SSE subscription and the smoke test asserts this method never touches it.
    pub async fn send_object_log(&self, device: &Device) -> BackendSendResult {
        if !self.http.config().is_backend_sync_enabled {
            return BackendSendResult::failed("Backend sync disabled.");
        }

        let Some(object_id) = resolve_object_id(self.http.config(), device.id) else {
            return BackendSendResult::failed(format!(
                "No backend object mapping for device {}.",
                device.id
            ));
        };

        let path = format!("/v1/service/objects/{}/logs", escape_data_string(object_id));

        match json_body(&create_object_log(device)) {
            Ok(body) => self.http.send(HttpMethod::Post, &path, Some(body)).await,
            Err(message) => BackendSendResult::failed(message),
        }
    }
}
