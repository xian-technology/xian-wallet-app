//! WebKit aborts when its hardware renderer cannot open the graphics driver.
//! The wallet then closes, or stays open with an empty window when only
//! WebKit's own drawing process is gone.
use tauri::WebviewWindow;
use webkit2gtk::WebViewExt;

const HARDWARE_OFF: &str = "WEBKIT_DISABLE_DMABUF_RENDERER";

/// Draw without the graphics driver, unless the user sets the variable to 0.
/// Call this before any other thread starts. WebKit's process inherits it.
pub fn avoid_graphics_driver() {
    if std::env::var_os(HARDWARE_OFF).is_none() {
        std::env::set_var(HARDWARE_OFF, "1");
    }
}

pub fn on_crash(window: &WebviewWindow, report: impl Fn() + Send + 'static) -> tauri::Result<()> {
    window.with_webview(move |view| {
        view.inner()
            .connect_web_process_terminated(move |_, _| report());
    })
}
