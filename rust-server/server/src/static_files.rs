// SPDX-License-Identifier: MIT
//! Static files: the launcher UI (built into the binary, or SC6_UI) and optional /portraits/ (SC6_PORTRAITS).
//! Same rules as the Node server: "/" is index.html, paths are not URL-decoded, anything outside the root is 403.
use crate::App;
use axum::body::Body;
use axum::extract::State;
use axum::http::{header, StatusCode, Uri};
use axum::response::Response;
use include_dir::{include_dir, Dir};
use std::path::{Path, PathBuf};
use std::sync::Arc;

static UI: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/../../ui");

fn mime(p: &str) -> &'static str {
    let ext = Path::new(p).extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).unwrap_or_default();
    match ext.as_str() {
        "html" => "text/html; charset=utf-8", "js" => "text/javascript", "css" => "text/css", "png" => "image/png",
        "jpg" => "image/jpeg", "svg" => "image/svg+xml", "json" => "application/json", "woff2" => "font/woff2", "webp" => "image/webp",
        _ => "application/octet-stream",
    }
}

/// path.posix.normalize('/' + rel): resolves . and .. (clamped at the root, like Node).
fn normalize(rel: &str) -> Option<String> {
    let mut parts: Vec<&str> = vec![];
    for seg in rel.split('/') {
        match seg { "" | "." => {}, ".." => { parts.pop(); }, s => parts.push(s) }
    }
    Some(parts.join("/"))
}

fn status(code: StatusCode, body: &'static str) -> Response { Response::builder().status(code).body(Body::from(body)).unwrap() }

fn file_reply(name: &str, bytes: Vec<u8>) -> Response {
    Response::builder().status(200).header(header::CONTENT_TYPE, mime(name)).header(header::CACHE_CONTROL, "no-cache")
        .body(Body::from(bytes)).unwrap()
}

async fn from_dir(root: &Path, rel: &str) -> Response {
    // Node path.resolve(root, '.' + normalized) then a startsWith(root) check
    let Some(norm) = normalize(rel) else { return status(StatusCode::FORBIDDEN, "") };
    if norm.contains('\\') || norm.contains(':') { return status(StatusCode::FORBIDDEN, ""); }
    let file: PathBuf = root.join(&norm);
    match tokio::fs::metadata(&file).await {
        Ok(m) if m.is_file() => match tokio::fs::read(&file).await {
            Ok(b) => file_reply(&norm, b),
            Err(_) => status(StatusCode::NOT_FOUND, "not found"),
        },
        _ => status(StatusCode::NOT_FOUND, "not found"),
    }
}

pub async fn serve(State(app): State<Arc<App>>, uri: Uri) -> Response {
    let p = uri.path();
    if let Some(rest) = p.strip_prefix("/portraits/").map(|r| format!("/{r}")) {
        return match &app.cfg.portraits { Some(dir) => from_dir(dir, &rest).await, None => status(StatusCode::NOT_FOUND, "") };
    }
    let rel = if p == "/" { "/index.html" } else { p };
    if let Some(dir) = &app.cfg.ui { return from_dir(dir, rel).await; }
    let Some(norm) = normalize(rel) else { return status(StatusCode::FORBIDDEN, "") };
    match UI.get_file(&norm) {
        Some(f) => file_reply(&norm, f.contents().to_vec()),
        None => status(StatusCode::NOT_FOUND, "not found"),
    }
}
