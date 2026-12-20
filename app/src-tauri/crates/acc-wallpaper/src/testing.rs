//! Shared by the upload tests: a fake app and a phone that speaks HTTP. 127.0.0.1 only.

use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use image::RgbImage;

use crate::{Host, Monitor, WallpaperError};

#[derive(Default)]
pub struct FakeHost {
    pub applied: Mutex<Vec<(RgbImage, usize)>>,
    pub changes: AtomicUsize,
    pub fail: AtomicBool,
}

impl Host for FakeHost {
    fn pc_name(&self) -> String {
        "ACC-POS-02".to_owned()
    }
    fn monitor(&self) -> Monitor {
        Monitor {
            width: 320,
            height: 181,
        }
    }
    fn apply(&self, collage: RgbImage, count: usize) -> Result<(), WallpaperError> {
        if self.fail.load(Ordering::SeqCst) {
            return Err(WallpaperError::PolicyLocked);
        }
        self.applied.lock().unwrap().push((collage, count));
        Ok(())
    }
    fn session_changed(&self) {
        self.changes.fetch_add(1, Ordering::SeqCst);
    }
}

pub fn runtime() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap()
}

pub fn host() -> Arc<FakeHost> {
    Arc::new(FakeHost::default())
}

/// A port nobody uses right now.
pub fn free_port() -> u16 {
    TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

pub struct Answer {
    pub status: u16,
    pub head: String,
    pub body: Vec<u8>,
}

impl Answer {
    pub fn text(&self) -> String {
        String::from_utf8(self.body.clone()).unwrap()
    }
    pub fn json(&self) -> serde_json::Value {
        serde_json::from_slice(&self.body).unwrap()
    }
}

/// One request on its own connection; `from` is the phone's address (all of 127/8 is this PC).
pub fn request(from: Ipv4Addr, to: SocketAddr, method: &str, path: &str, body: &[u8]) -> Answer {
    try_request(from, to, method, path, body).expect("an answer")
}

pub fn try_request(
    from: Ipv4Addr,
    to: SocketAddr,
    method: &str,
    path: &str,
    body: &[u8],
) -> std::io::Result<Answer> {
    let mut stream = connect(from, to)?;
    stream.set_read_timeout(Some(Duration::from_secs(30)))?;
    write!(
        stream,
        "{method} {path} HTTP/1.1\r\nHost: {to}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    )?;
    // The server may answer and hang up before it has read a body it refuses.
    let _ = stream.write_all(body);
    let mut answer = Vec::new();
    let read = stream.read_to_end(&mut answer);
    let split = answer
        .windows(4)
        .position(|four| four == b"\r\n\r\n")
        .ok_or_else(|| {
            read.err()
                .unwrap_or_else(|| std::io::Error::other("no answer"))
        })?;
    let head = String::from_utf8_lossy(&answer[..split]).into_owned();
    Ok(Answer {
        status: head.split(' ').nth(1).unwrap().parse().unwrap(),
        body: answer[split + 4..].to_vec(),
        head,
    })
}

fn connect(from: Ipv4Addr, to: SocketAddr) -> std::io::Result<TcpStream> {
    if from == Ipv4Addr::LOCALHOST {
        return TcpStream::connect(to);
    }
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;
    let stream = runtime.block_on(async {
        let socket = tokio::net::TcpSocket::new_v4()?;
        socket.bind((from, 0).into())?;
        socket.connect(to).await?.into_std()
    })?;
    stream.set_nonblocking(false)?;
    Ok(stream)
}
