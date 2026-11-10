//! Blocking reqwest [`Fetcher`] (cargo feature `http`, off by default).
//!
//! For the launcher, which has no async runtime. rustls only, so no system OpenSSL. Redirects are
//! followed only to URLs that pass [`check_url`], so an https endpoint can never be bounced onto
//! plain http. Proxy settings come from reqwest's defaults (environment variables).

use std::io::Read;
use std::time::Duration;

use reqwest::blocking::Client;
use reqwest::redirect::Policy;

use crate::endpoints::{
    check_url, classify_transport, FetchError, Fetcher, Stage, MAX_MANIFEST_BYTES,
};

const MAX_REDIRECTS: usize = 5;

pub struct HttpFetcher {
    client: Client,
    max_body: usize,
}

impl HttpFetcher {
    /// `timeout` bounds each request end to end. Bodies are capped at [`MAX_MANIFEST_BYTES`]; see
    /// [`Self::with_max_body`] for installers.
    pub fn new(timeout: Duration) -> Result<Self, reqwest::Error> {
        let client = Client::builder()
            .timeout(timeout)
            .redirect(Policy::custom(|attempt| {
                if attempt.previous().len() >= MAX_REDIRECTS {
                    attempt.error("too many redirects")
                } else if check_url(attempt.url().as_str()).is_err() {
                    attempt.error("redirect target is not allowed")
                } else {
                    attempt.follow()
                }
            }))
            .build()?;
        Ok(Self {
            client,
            max_body: MAX_MANIFEST_BYTES,
        })
    }

    /// The same fetcher with another body cap, e.g. `handoff::MAX_INSTALLER_BYTES` for installers.
    pub fn with_max_body(mut self, max_body: usize) -> Self {
        self.max_body = max_body;
        self
    }
}

impl Fetcher for HttpFetcher {
    fn fetch(&self, url: &str) -> Result<Vec<u8>, FetchError> {
        let response = self.client.get(url).send().map_err(transport_error)?;

        let status = response.status();
        if !status.is_success() {
            return Err(FetchError {
                stage: Stage::Http,
                status: Some(status.as_u16()),
                detail: format!("HTTP {status}"),
            });
        }

        // One byte past the cap tells "exactly at the limit" from "over it".
        let mut body = Vec::new();
        response
            .take(self.max_body as u64 + 1)
            .read_to_end(&mut body)
            .map_err(|e| FetchError {
                stage: classify_transport(&chain_text(&e), false),
                status: Some(status.as_u16()),
                detail: format!("body read failed: {}", chain_text(&e)),
            })?;
        if body.len() > self.max_body {
            return Err(FetchError {
                stage: Stage::Http,
                status: Some(status.as_u16()),
                detail: format!("body exceeds {} bytes", self.max_body),
            });
        }
        Ok(body)
    }
}

fn transport_error(error: reqwest::Error) -> FetchError {
    let is_connect = error.is_connect();
    // `without_url`: the error text must not echo query strings into logs.
    let error = error.without_url();
    let text = chain_text(&error);
    FetchError {
        stage: classify_transport(&text, is_connect),
        status: None,
        detail: text,
    }
}

/// The error plus its `source()` chain, joined, which is where the DNS / TLS wording lives.
fn chain_text(error: &dyn std::error::Error) -> String {
    let mut text = error.to_string();
    let mut source = error.source();
    while let Some(inner) = source {
        text.push_str(" / ");
        text.push_str(&inner.to_string());
        source = inner.source();
    }
    text
}
