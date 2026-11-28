//! `arctix-model://` protocol: download-once, verified, cached model files for background removal.
//!
//! The web build serves the same files from `/models/` (built by `tools/birefnet/build.py`);
//! the hashes below must match that build's `SHA256SUMS`.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::http::{header, Request, Response, StatusCode};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::Mutex;

/// GitHub release that holds the model files (created by .github/workflows/models.yml).
const RELEASE_URL: &str = "https://github.com/sercedd/Arctix/releases/download/models-birefnet-v1/";

struct ModelFile {
  /// Path as requested by the app, e.g. `birefnet-lite-1024/onnx/model.onnx`.
  path: &'static str,
  /// Release asset name (release assets are flat, so directories are folded into the name).
  asset: &'static str,
  sha256: &'static str,
  mime: &'static str,
}

const FILES: &[ModelFile] = &[
  ModelFile {
    path: "birefnet-lite-1024/config.json",
    asset: "birefnet-lite-1024.config.json",
    sha256: "50acd2d700ee3d5facdcf3aab2312bb586372726dce8bdd5741bdae0ca6eb84f",
    mime: "application/json",
  },
  ModelFile {
    path: "birefnet-lite-1024/preprocessor_config.json",
    asset: "birefnet-lite-1024.preprocessor_config.json",
    sha256: "447d9ccb2c4129ab0ca045fc293e7d79dbc45e293ac1e94818d865db77f65a54",
    mime: "application/json",
  },
  ModelFile {
    path: "birefnet-lite-1024/onnx/model.onnx",
    asset: "birefnet-lite-1024.model.onnx",
    sha256: "fa559dd638c6c0b1446d314f55eb63be021a74ef1bfa4bf59d173d86b1744707",
    mime: "application/octet-stream",
  },
  ModelFile {
    path: "birefnet-lite-1024/onnx/model_fp16.onnx",
    asset: "birefnet-lite-1024.model_fp16.onnx",
    sha256: "4059896039dfccb0f15b9080ff06d11d90e499449bb045e797055eb8901cf5f4",
    mime: "application/octet-stream",
  },
];

#[derive(Clone, Serialize)]
struct Progress<'a> {
  file: &'a str,
  loaded: u64,
  total: u64,
}

/// One download at a time; parallel requests for the same file wait instead of racing.
fn download_lock() -> &'static Mutex<()> {
  static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
  LOCK.get_or_init(|| Mutex::new(()))
}

pub async fn serve(app: &AppHandle, req: &Request<Vec<u8>>) -> Response<Vec<u8>> {
  if req.method() == "OPTIONS" {
    return respond(StatusCode::NO_CONTENT, "text/plain", Vec::new());
  }
  let path = req.uri().path().trim_start_matches('/');
  let Some(file) = FILES.iter().find(|f| f.path == path) else {
    return respond(StatusCode::NOT_FOUND, "text/plain", b"unknown model file".to_vec());
  };
  let local = match ensure(app, file).await {
    Ok(p) => p,
    Err(e) => return respond(StatusCode::BAD_GATEWAY, "text/plain", e.into_bytes()),
  };
  // transformers.js probes sizes with `Range: bytes=0-0`; answer that without reading the whole file.
  if req.headers().get(header::RANGE).is_some() {
    let total = tokio::fs::metadata(&local).await.map(|m| m.len()).unwrap_or(0);
    let mut res = respond(StatusCode::PARTIAL_CONTENT, file.mime, Vec::new());
    res.headers_mut().insert(header::CONTENT_RANGE, format!("bytes 0-0/{total}").parse().unwrap());
    let mut first = [0u8; 1];
    let n = match tokio::fs::File::open(&local).await {
      Ok(mut f) => f.read(&mut first).await.unwrap_or(0),
      Err(_) => 0,
    };
    *res.body_mut() = first[..n].to_vec();
    return res;
  }
  match tokio::fs::read(&local).await {
    Ok(bytes) => respond(StatusCode::OK, file.mime, bytes),
    Err(e) => respond(StatusCode::INTERNAL_SERVER_ERROR, "text/plain", e.to_string().into_bytes()),
  }
}

fn respond(status: StatusCode, mime: &str, body: Vec<u8>) -> Response<Vec<u8>> {
  Response::builder()
    .status(status)
    .header(header::CONTENT_TYPE, mime)
    // The app runs cross-origin isolated (COEP require-corp), so cross-origin responses must opt in.
    .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
    .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "*")
    .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "Content-Length, Content-Range")
    .header("Cross-Origin-Resource-Policy", "cross-origin")
    // Files are cached on disk already; don't keep a second copy in the WebView cache.
    .header(header::CACHE_CONTROL, "no-store")
    .body(body)
    .unwrap()
}

/// Returns the cached file, downloading and verifying it first if needed.
async fn ensure(app: &AppHandle, file: &ModelFile) -> Result<PathBuf, String> {
  let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("models");
  let local = dir.join(file.path);
  let _guard = download_lock().lock().await;
  if local.exists() {
    return Ok(local);
  }
  if let Some(parent) = local.parent() {
    tokio::fs::create_dir_all(parent).await.map_err(|e| e.to_string())?;
  }
  let part = local.with_extension("part");
  let result = download(app, file, &part).await;
  if let Err(e) = result {
    let _ = tokio::fs::remove_file(&part).await;
    return Err(e);
  }
  tokio::fs::rename(&part, &local).await.map_err(|e| e.to_string())?;
  Ok(local)
}

async fn download(app: &AppHandle, file: &ModelFile, part: &Path) -> Result<(), String> {
  let url = format!("{RELEASE_URL}{}", file.asset);
  let mut res = reqwest::get(&url).await.map_err(|e| format!("Could not download the model: {e}"))?;
  if !res.status().is_success() {
    return Err(format!("Could not download the model ({} from {url}).", res.status()));
  }
  let total = res.content_length().unwrap_or(0);
  let mut out = tokio::fs::File::create(part).await.map_err(|e| e.to_string())?;
  let mut hasher = Sha256::new();
  let (mut loaded, mut reported) = (0u64, 0u64);
  while let Some(chunk) = res.chunk().await.map_err(|e| format!("Download interrupted: {e}"))? {
    hasher.update(&chunk);
    out.write_all(&chunk).await.map_err(|e| e.to_string())?;
    loaded += chunk.len() as u64;
    if loaded - reported >= 1 << 20 || loaded == total {
      reported = loaded;
      let _ = app.emit("model-download", Progress { file: file.path, loaded, total });
    }
  }
  out.flush().await.map_err(|e| e.to_string())?;
  let got = format!("{:x}", hasher.finalize());
  if got != file.sha256 {
    return Err(format!("The downloaded model failed its integrity check (SHA-256 {got})."));
  }
  Ok(())
}
