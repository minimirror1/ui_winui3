//! The phone page, compiled into the binary (spec §7.4): nothing is fetched from anywhere else.
//! `no-cache` + `ETag`, so an app update shows on the next load.

use std::sync::OnceLock;

use hyper::header::{HeaderValue, CACHE_CONTROL, ETAG, IF_NONE_MATCH};
use hyper::{HeaderMap, StatusCode};
use sha2::{Digest, Sha256};

use super::http::{reply, Reply};

struct Asset {
    path: &'static str,
    content_type: &'static str,
    body: &'static str,
}

const INDEX: Asset = Asset {
    path: "/",
    content_type: "text/html; charset=utf-8",
    body: include_str!("../../mobile/index.html"),
};

const ASSETS: [Asset; 4] = [
    Asset {
        path: "/assets/app.css",
        content_type: "text/css; charset=utf-8",
        body: include_str!("../../mobile/app.css"),
    },
    Asset {
        path: "/assets/app.js",
        content_type: "text/javascript; charset=utf-8",
        body: include_str!("../../mobile/app.js"),
    },
    Asset {
        path: "/assets/strings.js",
        content_type: "text/javascript; charset=utf-8",
        body: include_str!("../../mobile/strings.js"),
    },
    Asset {
        path: "/assets/icon.svg",
        content_type: "image/svg+xml",
        body: include_str!("../../mobile/icon.svg"),
    },
];

fn etags() -> &'static [String; 5] {
    static TAGS: OnceLock<[String; 5]> = OnceLock::new();
    TAGS.get_or_init(|| {
        let tag = |body: &str| {
            let digest = Sha256::digest(body.as_bytes());
            let hex: String = digest[..8].iter().map(|b| format!("{b:02x}")).collect();
            format!("\"{hex}\"")
        };
        [
            tag(INDEX.body),
            tag(ASSETS[0].body),
            tag(ASSETS[1].body),
            tag(ASSETS[2].body),
            tag(ASSETS[3].body),
        ]
    })
}

/// A file under `/assets/`, or `None`.
pub fn asset(path: &str, request: &HeaderMap) -> Option<Reply> {
    let index = ASSETS.iter().position(|asset| asset.path == path)?;
    Some(serve(&ASSETS[index], &etags()[index + 1], request))
}

/// The page itself, for every route the page handles (`/`, `/login`, `/s`, …).
pub fn index(request: &HeaderMap) -> Reply {
    serve(&INDEX, &etags()[0], request)
}

/// Every embedded file, for the size budget test.
#[cfg(test)]
pub fn total_size() -> usize {
    INDEX.body.len() + ASSETS.iter().map(|asset| asset.body.len()).sum::<usize>()
}

fn serve(asset: &Asset, etag: &str, request: &HeaderMap) -> Reply {
    let fresh = request
        .get(IF_NONE_MATCH)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.split(',').any(|tag| tag.trim() == etag));
    let mut response = if fresh {
        reply(StatusCode::NOT_MODIFIED, asset.content_type, "")
    } else {
        reply(StatusCode::OK, asset.content_type, asset.body)
    };
    let headers = response.headers_mut();
    headers.insert(CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    if let Ok(value) = HeaderValue::from_str(etag) {
        headers.insert(ETAG, value);
    }
    response
}

#[test]
fn embedded_bundle_stays_small() {
    assert!(total_size() < 256 * 1024);
}

#[test]
fn the_page_names_no_outside_address() {
    // The phone must never reach past the PC: no CDN, web font, analytics or remote image.
    // Allowed: the SVG namespace (an identifier, never fetched), LAN addresses the page builds
    // from what the user typed (`http://${…}`), and the `192.168.0.` hint of the IP field.
    let bodies = std::iter::once(INDEX.body).chain(ASSETS.iter().map(|asset| asset.body));
    for body in bodies {
        for (at, _) in body.match_indices("//") {
            let before = &body[..at];
            let after = &body[at + 2..];
            let is_url = before.ends_with("http:") || before.ends_with("https:") || before.ends_with("url(")
                || before.ends_with("\"") || before.ends_with('\'') || before.ends_with('`');
            if !is_url {
                continue;
            }
            let allowed = after.starts_with("www.w3.org/2000/svg")
                || after.starts_with("${")
                || after.starts_with("192.168.0.");
            assert!(allowed, "outside address: {}", &body[at.saturating_sub(10)..(at + 40).min(body.len())]);
        }
        assert!(!body.contains("@import"));
    }
}
