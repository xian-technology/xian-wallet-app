#[cfg(any(target_os = "linux", all(unix, test)))]
mod activation;
mod files;
mod links;
#[cfg(target_os = "linux")]
mod renderer;
mod vault;

use std::time::{Duration, SystemTime};
use tauri::{
    webview::NewWindowResponse, AppHandle, Manager, Url, WebviewWindow, WebviewWindowBuilder,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

#[cfg(target_os = "windows")]
const ORIGIN: &str = "http://tauri.localhost/";
#[cfg(not(target_os = "windows"))]
const ORIGIN: &str = "tauri://localhost/";

#[cfg(target_os = "linux")]
const RENDERER_CRASH: &str = "Xian Wallet can no longer draw its window and has to close. \
    Open it again. If this keeps happening, update your graphics driver.";

fn local_document(url: &Url) -> bool {
    url.as_str() == ORIGIN || url.as_str() == "about:srcdoc"
}

fn missed_ticks(previous: SystemTime, now: SystemTime) -> bool {
    now.duration_since(previous)
        .map_or(true, |delay| delay >= Duration::from_secs(5))
}

// SystemTime includes sleep on macOS, where monotonic clocks can pause.
// The controller also enforces its normal session deadline on every operation.
fn watch_for_resume(window: WebviewWindow) {
    std::thread::spawn(move || {
        let mut last = SystemTime::now();
        loop {
            std::thread::sleep(Duration::from_secs(1));
            let now = SystemTime::now();
            if missed_ticks(last, now)
                && window
                    .eval("window.dispatchEvent(new Event('xian-lock'))")
                    .is_err()
            {
                break;
            }
            last = now;
        }
    });
}

// Nobody sees the terminal output of an app opened from a menu, so say why it
// stops. The wallet closes together with the message.
fn stop(app: &AppHandle, reason: &str) {
    eprintln!("{reason}");
    let handle = app.clone();
    app.dialog()
        .message(reason)
        .title("Xian Wallet stopped")
        .kind(MessageDialogKind::Error)
        .show(move |_| handle.exit(1));
}

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    if let Err(e) = open_wallet(app) {
        stop(app.handle(), &format!("Xian Wallet could not start: {e}"));
    }
    Ok(())
}

fn open_wallet(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let path = app.path().app_local_data_dir()?.join("wallet");
    #[cfg(target_os = "linux")]
    let endpoint = path.join(".activate");
    match vault::Vault::new(path) {
        Ok(vault) => {
            app.manage(vault);
        }
        #[cfg(target_os = "linux")]
        Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
            activation::notify(
                &endpoint,
                std::env::args_os()
                    .skip(1)
                    .map(|a| a.to_string_lossy().into_owned()),
            )?;
            app.cleanup_before_exit();
            std::process::exit(0);
        }
        Err(e) => return Err(e.into()),
    }
    #[cfg(target_os = "linux")]
    let activation = activation::bind(&endpoint)?;
    let config = &app.config().app.windows[0];
    let window = WebviewWindowBuilder::from_config(app, config)?
        .prevent_overflow()
        .on_navigation(local_document)
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false)
        .build()?;
    #[cfg(target_os = "linux")]
    {
        let handle = app.handle().clone();
        renderer::on_crash(&window, move || stop(&handle, RENDERER_CRASH))?;
        activation::listen(activation, window.clone());
    }
    watch_for_resume(window);
    Ok(())
}

pub fn run() {
    #[cfg(target_os = "linux")]
    renderer::avoid_graphics_driver();
    let builder = tauri::Builder::default();
    #[cfg(not(target_os = "linux"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }));
    builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(files::Exports::default())
        .setup(setup)
        .invoke_handler(tauri::generate_handler![
            vault::vault_read,
            vault::vault_write,
            vault::vault_remove,
            files::pick_wallet_file,
            files::choose_wallet_export,
            files::save_wallet_file,
            files::copy_wallet_text,
            files::paste_wallet_text,
            links::open_external
        ])
        .run(tauri::generate_context!())
        .expect("could not start Xian Wallet");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_wallet_and_private_frame_can_navigate() {
        for allowed in [ORIGIN, "about:srcdoc"] {
            assert!(local_document(&Url::parse(allowed).unwrap()));
        }
        for blocked in [
            "https://example.com/",
            "tauri://localhost/assets/x.html",
            "http://tauri.localhost.example.com/",
            "tauri://localhost@evil.example/",
            "file:///tmp/index.html",
            "data:text/html,hi",
        ] {
            assert!(!local_document(&Url::parse(blocked).unwrap()));
        }
    }

    #[test]
    fn suspension_and_clock_rollback_end_the_session() {
        let start = SystemTime::now();
        assert!(!missed_ticks(start, start + Duration::from_secs(1)));
        assert!(missed_ticks(start, start + Duration::from_secs(5)));
        assert!(missed_ticks(start, start - Duration::from_secs(1)));
    }
}
