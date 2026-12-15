//! The two result records the WinUI backend services return, plus the one error the transport
//! is allowed to raise.
//!
//! `BackendSendResult` and `BackendFetchResult<T>` live in
//! `legacy-winui/.../Core/Models/BackendSendResult.cs`; neither carries an exception, because
//! every service catches `HttpRequestException` / `TaskCanceledException` / `JsonException` and
//! folds the message into `Message`. [`TransportError`] is the Rust stand-in for exactly that set
//! of caught exceptions: anything a transport reports is a failed exchange, never a panic.

use thiserror::Error;

/// A transport-level failure — the port of the caught `HttpRequestException` /
/// `TaskCanceledException`.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
#[error("{message}")]
pub struct TransportError {
    /// `ex.Message`, which is what lands in the traffic log and in the result.
    pub message: String,
}

impl TransportError {
    /// Wraps a message.
    pub fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
        }
    }
}

/// `BackendSendResult` — a write that either reached the backend or did not.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackendSendResult {
    /// Whether the backend answered 2xx.
    pub success: bool,
    /// HTTP status, or `None` when the request never completed.
    pub status_code: Option<u16>,
    /// `"OK"` on success, otherwise the response body or the error message.
    pub message: String,
}

impl BackendSendResult {
    /// The 2xx case.
    pub fn ok(status_code: u16) -> Self {
        Self {
            success: true,
            status_code: Some(status_code),
            message: "OK".to_owned(),
        }
    }

    /// A request that completed with a non-2xx status.
    pub fn rejected(status_code: u16, message: impl Into<String>) -> Self {
        Self {
            success: false,
            status_code: Some(status_code),
            message: message.into(),
        }
    }

    /// A request that never produced a status: bad URL, transport error, or a local guard.
    pub fn failed(message: impl Into<String>) -> Self {
        Self {
            success: false,
            status_code: None,
            message: message.into(),
        }
    }
}

/// `BackendFetchResult<T>` — a read that either produced a `T` or did not.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackendFetchResult<T> {
    /// Whether the backend answered 2xx *and* the body parsed.
    pub success: bool,
    /// HTTP status, or `None` when the request never completed.
    pub status_code: Option<u16>,
    /// `"OK"` on success, otherwise the response body or the error message.
    pub message: String,
    /// The parsed body, present only on success.
    pub data: Option<T>,
}

impl<T> BackendFetchResult<T> {
    /// The 2xx-and-parsed case.
    pub fn ok(status_code: u16, data: T) -> Self {
        Self {
            success: true,
            status_code: Some(status_code),
            message: "OK".to_owned(),
            data: Some(data),
        }
    }

    /// A request that completed but whose body was rejected or non-2xx.
    pub fn rejected(status_code: u16, message: impl Into<String>) -> Self {
        Self {
            success: false,
            status_code: Some(status_code),
            message: message.into(),
            data: None,
        }
    }

    /// A request that never produced a status: bad URL, transport error, or a parse failure.
    pub fn failed(message: impl Into<String>) -> Self {
        Self {
            success: false,
            status_code: None,
            message: message.into(),
            data: None,
        }
    }

    /// The parsed body on success, otherwise the failure message.
    ///
    /// The constructors above make `success` and `data.is_some()` equivalent; the fields are
    /// `pub`, so a hand-built `success` result without a body still maps to an `Err` rather than
    /// a panic.
    pub fn into_data(self) -> Result<T, String> {
        if !self.success {
            return Err(self.message);
        }
        self.data
            .ok_or_else(|| "Backend response body is empty.".to_owned())
    }

    /// [`Self::into_data`], but a rejected response's message starts with `HTTP {status}: `, so
    /// the UI can still tell a 400 from a 500 when the body itself names no status.
    pub fn into_data_with_status(self) -> Result<T, String> {
        match self.status_code {
            Some(status) if !self.success => Err(format!("HTTP {status}: {}", self.message)),
            _ => self.into_data(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn into_data_returns_the_body_on_ok() {
        assert_eq!(BackendFetchResult::ok(200, 7).into_data(), Ok(7));
    }

    #[test]
    fn into_data_returns_the_message_on_rejected_and_failed() {
        assert_eq!(
            BackendFetchResult::<i32>::rejected(404, "not found").into_data(),
            Err("not found".to_owned())
        );
        assert_eq!(
            BackendFetchResult::<i32>::failed("connection refused").into_data(),
            Err("connection refused".to_owned())
        );
    }

    #[test]
    fn into_data_with_status_prefixes_only_rejections() {
        assert_eq!(
            BackendFetchResult::<i32>::rejected(400, r#"{"message":"bad name"}"#)
                .into_data_with_status(),
            Err(r#"HTTP 400: {"message":"bad name"}"#.to_owned())
        );
        assert_eq!(
            BackendFetchResult::<i32>::failed("connection refused").into_data_with_status(),
            Err("connection refused".to_owned())
        );
        assert_eq!(
            BackendFetchResult::ok(201, 7).into_data_with_status(),
            Ok(7)
        );
    }

    #[test]
    fn into_data_reports_a_success_without_a_body() {
        let result = BackendFetchResult::<i32> {
            data: None,
            ..BackendFetchResult::ok(200, 0)
        };
        assert_eq!(
            result.into_data(),
            Err("Backend response body is empty.".to_owned())
        );
    }
}
