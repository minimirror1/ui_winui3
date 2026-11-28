//! Leak audit M3 — backend commands built a fresh `reqwest::Client` (no timeouts) per call.
//!
//! Every test drives `BackendServerCatalogClient::new(ReqwestTransport::shared_command()?, …)`,
//! which is exactly what `commands/backend.rs::catalog_client_with` does per IPC call, against a
//! real `127.0.0.1` keep-alive server that counts the TCP connections it accepted.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use acc_backend::catalog::BackendServerCatalogClient;
use acc_backend::http::{ReqwestTransport, COMMAND_REQUEST_TIMEOUT};
use acc_backend::BackendConfig;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

/// An HTTP/1.1 server that keeps connections open and answers every request on them.
struct KeepAliveServer {
    base_url: String,
    accepted: Arc<AtomicUsize>,
    /// Lower-cased request heads, oldest first.
    heads: Arc<Mutex<Vec<String>>>,
}

impl KeepAliveServer {
    /// `body` is the JSON every request gets; `hang` makes it read requests and never answer.
    async fn spawn(body: &'static str, hang: bool) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base_url = format!("http://{}", listener.local_addr().unwrap());
        let accepted = Arc::new(AtomicUsize::new(0));
        let heads = Arc::new(Mutex::new(Vec::new()));

        let (accepted_in, heads_in) = (Arc::clone(&accepted), Arc::clone(&heads));
        tokio::spawn(async move {
            while let Ok((stream, _)) = listener.accept().await {
                accepted_in.fetch_add(1, Ordering::SeqCst);
                tokio::spawn(serve(stream, body, hang, Arc::clone(&heads_in)));
            }
        });

        Self {
            base_url,
            accepted,
            heads,
        }
    }

    fn accepted(&self) -> usize {
        self.accepted.load(Ordering::SeqCst)
    }

    fn heads(&self) -> Vec<String> {
        self.heads.lock().unwrap().clone()
    }
}

async fn serve(
    mut stream: TcpStream,
    body: &'static str,
    hang: bool,
    heads: Arc<Mutex<Vec<String>>>,
) {
    let mut buf = Vec::new();
    let mut chunk = [0_u8; 1024];
    loop {
        // Bodyless GETs only, so a request ends at the blank line.
        let Some(end) = buf.windows(4).position(|window| window == b"\r\n\r\n") else {
            match stream.read(&mut chunk).await {
                Ok(n) if n > 0 => buf.extend_from_slice(&chunk[..n]),
                _ => return,
            }
            continue;
        };
        let head = String::from_utf8_lossy(&buf[..end]).to_ascii_lowercase();
        buf.drain(..end + 4);
        heads.lock().unwrap().push(head);

        if hang {
            continue;
        }
        let response = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        );
        if stream.write_all(response.as_bytes()).await.is_err() {
            return;
        }
    }
}

const STORES_A: &str = r#"{"stores":[{"id":"store-a","store_name":"A","country_code":"KR"}]}"#;
const STORES_B: &str = r#"{"stores":[{"id":"store-b","store_name":"B","country_code":"KR"}]}"#;

fn config(base_url: &str, api_key: &str) -> BackendConfig {
    BackendConfig {
        base_url: base_url.to_owned(),
        api_key: api_key.to_owned(),
        bearer_token: format!("bearer-{api_key}"),
        ..BackendConfig::default()
    }
}

/// One IPC call's worth of work, as `commands/backend.rs` does it.
async fn store_ids(config: BackendConfig) -> Result<Vec<String>, String> {
    let transport = ReqwestTransport::shared_command().map_err(|error| error.message)?;
    let client = BackendServerCatalogClient::new(transport, config, None);
    let list = client.get_store_list("KR").await.into_data()?;
    Ok(list
        .stores
        .into_iter()
        .map(|store| store.store_id)
        .collect())
}

/// 50 sequential commands ride one pooled keep-alive connection instead of opening 50.
#[tokio::test]
async fn fifty_sequential_commands_reuse_pooled_connections() {
    let server = KeepAliveServer::spawn(STORES_A, false).await;

    for _ in 0..50 {
        assert_eq!(
            store_ids(config(&server.base_url, "key")).await,
            Ok(vec!["store-a".to_owned()])
        );
    }

    assert_eq!(server.heads().len(), 50);
    assert!(
        server.accepted() <= 2,
        "50 commands opened {} TCP connections",
        server.accepted()
    );
}

/// The base URL and both credentials are read from each call's config, so a settings change
/// reaches the very next call — including one that reuses a pooled connection.
#[tokio::test]
async fn settings_change_is_honoured_by_the_next_command() {
    let first = KeepAliveServer::spawn(STORES_A, false).await;
    let second = KeepAliveServer::spawn(STORES_B, false).await;

    assert_eq!(
        store_ids(config(&first.base_url, "key-1")).await,
        Ok(vec!["store-a".to_owned()])
    );
    // Same server, new key: the pooled connection must carry the new headers.
    assert_eq!(
        store_ids(config(&first.base_url, "key-2")).await,
        Ok(vec!["store-a".to_owned()])
    );
    // New base URL: the next call goes there, with that call's key.
    assert_eq!(
        store_ids(config(&second.base_url, "key-3")).await,
        Ok(vec!["store-b".to_owned()])
    );

    let first_heads = first.heads();
    assert_eq!(first_heads.len(), 2);
    assert!(first_heads[0].contains("x-api-key: key-1"));
    assert!(first_heads[0].contains("authorization: bearer bearer-key-1"));
    assert!(first_heads[1].contains("x-api-key: key-2"));
    assert!(first_heads[1].contains("authorization: bearer bearer-key-2"));
    assert!(!first_heads[1].contains("key-1"));

    let second_heads = second.heads();
    assert_eq!(second_heads.len(), 1);
    assert!(second_heads[0].contains("x-api-key: key-3"));
    assert!(!second_heads[0].contains("key-2"));
}

/// A server that accepts the request and never answers fails the command within the request
/// timeout, with text the UI classifies as a timeout (`/timed out|timeout/i` in
/// `serverErrorText.ts`), instead of leaving the IPC call pending forever.
#[tokio::test]
async fn hung_server_fails_the_command_with_a_timeout_error() {
    let server = KeepAliveServer::spawn(STORES_A, true).await;
    let total = Duration::from_millis(300);
    let transport = ReqwestTransport::with_timeouts(Duration::from_secs(1), total).unwrap();
    let client = BackendServerCatalogClient::new(transport, config(&server.base_url, "key"), None);

    let started = Instant::now();
    let result = tokio::time::timeout(Duration::from_secs(5), client.get_store_list("KR"))
        .await
        .expect("the request timeout ends the call; the test guard should never fire");
    let elapsed = started.elapsed();

    assert!(!result.success);
    assert_eq!(result.status_code, None);
    assert!(
        elapsed >= total && elapsed < Duration::from_secs(3),
        "took {elapsed:?}"
    );
    assert!(
        result.message.to_ascii_lowercase().contains("timed out"),
        "message not classifiable as a timeout: {}",
        result.message
    );
    assert_eq!(server.heads().len(), 1);
}

/// The production bound itself: present, and no longer than the ~30 s the IPC budget allows.
#[test]
fn command_request_timeout_is_bounded() {
    assert!(COMMAND_REQUEST_TIMEOUT > Duration::ZERO);
    assert!(COMMAND_REQUEST_TIMEOUT <= Duration::from_secs(30));
}
