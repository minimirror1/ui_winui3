//! A local TCP server standing in for the real backend, so `tests/connection_test.rs` never opens
//! a socket to anything outside `127.0.0.1`.

use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use chrono::{DateTime, Utc};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

/// What one accepted connection answers with.
pub enum MockReply {
    /// A well-formed HTTP response; `Content-Length`/`Connection: close` are added automatically.
    Http {
        status: u16,
        headers: Vec<(&'static str, String)>,
        body: String,
    },
    /// Raw bytes, verbatim — used to answer a TLS `ClientHello` with plaintext HTTP.
    Raw(Vec<u8>),
    /// Reads the request, then never answers — the hanging-server case.
    Hang,
}

/// A running mock server plus the request heads it has seen, oldest first.
pub struct MockServer {
    pub addr: SocketAddr,
    pub heads: Arc<Mutex<Vec<String>>>,
}

/// Binds `127.0.0.1:0` and answers every accepted connection with `reply(&head)`. The accept loop
/// and every connection task are spawned and never joined — they live for as long as the test
/// process does, same as the other recording fakes under `tests/support`.
pub async fn spawn<R>(reply: R) -> MockServer
where
    R: Fn(&str) -> MockReply + Send + Sync + 'static,
{
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("mock server binds a local port");
    let addr = listener.local_addr().expect("mock server has a local addr");
    let heads = Arc::new(Mutex::new(Vec::new()));
    let reply = Arc::new(reply);

    let heads_for_loop = Arc::clone(&heads);
    tokio::spawn(async move {
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                break;
            };
            let heads = Arc::clone(&heads_for_loop);
            let reply = Arc::clone(&reply);
            tokio::spawn(async move {
                handle_connection(stream, &heads, reply.as_ref()).await;
            });
        }
    });

    MockServer { addr, heads }
}

/// Reads with a 300 ms deadline, stopping early at `"\r\n\r\n"` — a TLS `ClientHello` never
/// contains that sequence, so the deadline (not the terminator) is what lets the TLS test's
/// connection fall through to a reply.
async fn handle_connection<F: Fn(&str) -> MockReply>(
    mut stream: TcpStream,
    heads: &Arc<Mutex<Vec<String>>>,
    reply: &F,
) {
    let mut buf = Vec::new();
    let mut chunk = [0_u8; 1024];

    let _ = tokio::time::timeout(Duration::from_millis(300), async {
        loop {
            match stream.read(&mut chunk).await {
                Ok(0) => break,
                Ok(n) => {
                    buf.extend_from_slice(&chunk[..n]);
                    if buf.windows(4).any(|window| window == b"\r\n\r\n") {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
    })
    .await;

    let head = String::from_utf8_lossy(&buf).into_owned();
    heads.lock().unwrap().push(head.clone());

    match reply(&head) {
        MockReply::Hang => std::future::pending::<()>().await,
        MockReply::Raw(bytes) => {
            let _ = stream.write_all(&bytes).await;
            let _ = stream.shutdown().await;
        }
        MockReply::Http {
            status,
            headers,
            body,
        } => {
            let mut response = format!(
                "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\n",
                body.len()
            );
            for (name, value) in headers {
                response.push_str(name);
                response.push_str(": ");
                response.push_str(&value);
                response.push_str("\r\n");
            }
            response.push_str("Connection: close\r\n\r\n");
            response.push_str(&body);

            let _ = stream.write_all(response.as_bytes()).await;
            let _ = stream.shutdown().await;
        }
    }
}

/// Binds an ephemeral port, reads it back, then drops the listener — so connecting to it
/// immediately afterwards reliably fails with "connection refused" instead of hitting a live
/// listener.
pub fn refused_port() -> u16 {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind ephemeral port");
    listener
        .local_addr()
        .expect("listener has a local addr")
        .port()
}

/// An HTTP-date `Date` header value — `DateTime::parse_from_rfc2822` accepts the trailing `GMT`.
pub fn http_date(now: DateTime<Utc>) -> String {
    now.format("%a, %d %b %Y %H:%M:%S GMT").to_string()
}
