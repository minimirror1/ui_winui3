//! Port of `legacy-winui/.../Infrastructure/BackendServerCatalogClient.cs`.
//!
//! Eight endpoints, each of which C# writes out in full — resolve the URI, build the request,
//! start the stopwatch, send, read the body, record, branch on the status. All of that lives in
//! [`BackendHttpClient`] here, so each method below is just its path, its method and its body.

use std::sync::Arc;

use serde::Serialize;

use crate::config::BackendConfig;
use crate::dto::{
    BackendObjectCreateRequest, BackendObjectCreateResponse, BackendObjectUpdateRequest,
    BackendPcAddResponse, BackendPcCreateRequest, BackendPcUpdateRequest,
    BackendStoreCreateRequest, BackendStoreCreateResponse, BackendStoreDetailResponse,
    BackendStoreListResponse, BackendStoreUpdateRequest,
};
use crate::error::{BackendFetchResult, BackendSendResult};
use crate::http::{escape_data_string, json_body, BackendHttpClient, HttpMethod, HttpTransport};

/// Why a new object's name was refused before any request was sent.
pub const BLANK_OBJECT_NAME: &str = "Object name must not be empty.";

/// A new object's name, trimmed; blank (empty or whitespace only) is an error the server would
/// otherwise reject with an opaque 4xx.
pub fn trimmed_object_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        Err(BLANK_OBJECT_NAME.to_owned())
    } else {
        Ok(trimmed.to_owned())
    }
}

/// `BackendServerCatalogClient` — the store / PC / object CRUD the backend-settings page drives.
pub struct BackendServerCatalogClient<T> {
    http: BackendHttpClient<T>,
}

impl<T: HttpTransport> BackendServerCatalogClient<T> {
    /// `new BackendServerCatalogClient(httpClient, settingsService, trafficTap)`.
    pub fn new(
        transport: T,
        config: BackendConfig,
        traffic_tap: Option<Arc<dyn crate::traffic::TrafficTap>>,
    ) -> Self {
        Self {
            http: BackendHttpClient::new(transport, config, traffic_tap),
        }
    }

    /// `GET /v1/service/stores/{store_id}/detail`.
    pub async fn get_store_detail(
        &self,
        store_id: &str,
    ) -> BackendFetchResult<BackendStoreDetailResponse> {
        let path = format!("/v1/service/stores/{}/detail", escape_data_string(store_id));
        self.http.fetch(HttpMethod::Get, &path, None).await
    }

    /// `GET /v1/service/stores?country_code={country_code}`.
    pub async fn get_store_list(
        &self,
        country_code: &str,
    ) -> BackendFetchResult<BackendStoreListResponse> {
        let path = format!(
            "/v1/service/stores?country_code={}",
            escape_data_string(country_code)
        );
        self.http.fetch(HttpMethod::Get, &path, None).await
    }

    /// `POST /v1/service/stores`.
    pub async fn create_store(
        &self,
        request: &BackendStoreCreateRequest,
    ) -> BackendFetchResult<BackendStoreCreateResponse> {
        match json_body(request) {
            Ok(body) => {
                self.http
                    .fetch(HttpMethod::Post, "/v1/service/stores", Some(body))
                    .await
            }
            Err(message) => BackendFetchResult::failed(message),
        }
    }

    /// `PUT /v1/service/stores/{store_id}`.
    pub async fn update_store(
        &self,
        store_id: &str,
        request: &BackendStoreUpdateRequest,
    ) -> BackendSendResult {
        let path = format!("/v1/service/stores/{}", escape_data_string(store_id));
        self.put(&path, request).await
    }

    /// `POST /v1/service/stores/{store_id}/pcs`.
    pub async fn create_pc(
        &self,
        store_id: &str,
        request: &BackendPcCreateRequest,
    ) -> BackendFetchResult<BackendPcAddResponse> {
        let path = format!("/v1/service/stores/{}/pcs", escape_data_string(store_id));
        match json_body(request) {
            Ok(body) => self.http.fetch(HttpMethod::Post, &path, Some(body)).await,
            Err(message) => BackendFetchResult::failed(message),
        }
    }

    /// `PUT /v1/service/stores/{store_id}/pcs/{pc_id}` — the PC metadata heartbeat.
    pub async fn update_pc_metadata(
        &self,
        store_id: &str,
        pc_id: &str,
        request: &BackendPcUpdateRequest,
    ) -> BackendSendResult {
        let path = format!(
            "/v1/service/stores/{}/pcs/{}",
            escape_data_string(store_id),
            escape_data_string(pc_id)
        );
        self.put(&path, request).await
    }

    /// `POST /v1/service/stores/{store_id}/pcs/{pc_id}/objects`. The name is sent trimmed; a
    /// blank one fails locally without a request ([`trimmed_object_name`]).
    pub async fn create_object(
        &self,
        store_id: &str,
        pc_id: &str,
        request: &BackendObjectCreateRequest,
    ) -> BackendFetchResult<BackendObjectCreateResponse> {
        let object_name = match trimmed_object_name(&request.object_name) {
            Ok(name) => name,
            Err(message) => return BackendFetchResult::failed(message),
        };
        let request = BackendObjectCreateRequest {
            object_name,
            ..request.clone()
        };
        let path = format!(
            "/v1/service/stores/{}/pcs/{}/objects",
            escape_data_string(store_id),
            escape_data_string(pc_id)
        );
        match json_body(&request) {
            Ok(body) => self.http.fetch(HttpMethod::Post, &path, Some(body)).await,
            Err(message) => BackendFetchResult::failed(message),
        }
    }

    /// `PUT /v1/service/objects/{object_id}`.
    pub async fn update_object(
        &self,
        object_id: &str,
        request: &BackendObjectUpdateRequest,
    ) -> BackendSendResult {
        let path = format!("/v1/service/objects/{}", escape_data_string(object_id));
        self.put(&path, request).await
    }

    async fn put<B: Serialize>(&self, path: &str, request: &B) -> BackendSendResult {
        match json_body(request) {
            Ok(body) => self.http.send(HttpMethod::Put, path, Some(body)).await,
            Err(message) => BackendSendResult::failed(message),
        }
    }
}
