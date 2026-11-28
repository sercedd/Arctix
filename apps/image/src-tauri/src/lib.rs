//! Arctix Image desktop shell (Tauri 2).
//!
//! Besides hosting the web app, it serves the background-removal model through the
//! `arctix-model` URI scheme. Model files are not bundled (that would put ~340 MB into every
//! update). They are downloaded once from the project's GitHub release, checked against pinned
//! SHA-256 hashes, and cached in the app's local data folder.

mod models;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  // reqwest is built without a bundled crypto provider (shared with the updater); install ring once.
  let _ = rustls::crypto::ring::default_provider().install_default();
  tauri::Builder::default()
    .plugin(tauri_plugin_updater::Builder::new().build())
    .plugin(tauri_plugin_process::init())
    .register_asynchronous_uri_scheme_protocol("arctix-model", |ctx, request, responder| {
      let app = ctx.app_handle().clone();
      tauri::async_runtime::spawn(async move {
        responder.respond(models::serve(&app, &request).await);
      });
    })
    .run(tauri::generate_context!())
    .expect("error while running Arctix Image");
}
