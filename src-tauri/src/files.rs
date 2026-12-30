//! Native open and save panels. Only a dialog can supply a path. No filesystem
//! or clipboard plugin permissions are granted to the frontend.
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{Manager, WebviewWindow};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;

const OPEN_ERROR: &str = "Could not read the selected file. Choose a local text file.";
const SAVE_ERROR: &str = "Could not save this file. Choose another location.";
const EXPIRED: &str = "Choose where to save the file again.";
const CLIPBOARD_ERROR: &str = "Could not access clipboard text.";

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum FileKind {
    Backup,
    Invoice,
}

impl FileKind {
    fn for_export(name: &str) -> Result<Self, &'static str> {
        if !name.starts_with("xian-") || name.len() > 100 {
            return Err(SAVE_ERROR);
        }
        let (stem, extension) = name.split_once('.').ok_or(SAVE_ERROR)?;
        if !stem.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-') {
            return Err(SAVE_ERROR);
        }
        match extension {
            "json" => Ok(Self::Backup),
            "xmi" => Ok(Self::Invoice),
            _ => Err(SAVE_ERROR),
        }
    }

    fn max_bytes(self) -> u64 {
        match self {
            // Allow the encrypted backup of a full vault plus base64 overhead.
            Self::Backup => 96 * 1024 * 1024,
            Self::Invoice => 32 * 1024,
        }
    }

    fn check_size(self, bytes: u64) -> Result<(), &'static str> {
        if (1..=self.max_bytes()).contains(&bytes) {
            return Ok(());
        }
        Err(match self {
            Self::Backup => "Choose a nonempty backup file of at most 96 MiB.",
            Self::Invoice => "Choose a one-time XIAN invoice file of at most 32 KiB.",
        })
    }

    fn file_dialog(
        self,
        window: &WebviewWindow,
    ) -> tauri_plugin_dialog::FileDialogBuilder<tauri::Wry> {
        let dialog = window.dialog().file().set_parent(window);
        match self {
            Self::Backup => dialog.add_filter("Encrypted Xian backup", &["json"]),
            Self::Invoice => dialog.add_filter("One-time XIAN invoice", &["xmi"]),
        }
    }
}

#[derive(Serialize)]
pub struct PickedFile {
    name: String,
    contents: String,
}

fn read_file(path: &Path, kind: FileKind) -> Result<PickedFile, &'static str> {
    let metadata = fs::symlink_metadata(path).map_err(|_| OPEN_ERROR)?;
    if !metadata.is_file() {
        return Err(OPEN_ERROR);
    }
    kind.check_size(metadata.len())?;
    // Bound the read itself even if the file grows while it is open.
    let mut contents = String::new();
    fs::File::open(path)
        .and_then(|file| {
            file.take(kind.max_bytes() + 1)
                .read_to_string(&mut contents)
        })
        .map_err(|_| OPEN_ERROR)?;
    kind.check_size(contents.len() as u64)?;
    let name = path
        .file_name()
        .ok_or(OPEN_ERROR)?
        .to_string_lossy()
        .into_owned();
    Ok(PickedFile { name, contents })
}

#[tauri::command]
pub async fn pick_wallet_file(
    window: WebviewWindow,
    kind: FileKind,
) -> Result<Option<PickedFile>, &'static str> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(file) = kind.file_dialog(&window).blocking_pick_file() else {
            return Ok(None);
        };
        let path = file.into_path().map_err(|_| OPEN_ERROR)?;
        read_file(&path, kind).map(Some)
    })
    .await
    .map_err(|_| OPEN_ERROR)?
}

// The SDK authenticates backups on import. Guard the export boundary against
// accidentally saving plaintext instead of an encrypted envelope.
fn encrypted_backup(text: &str) -> bool {
    let Ok(data) = serde_json::from_str::<serde_json::Value>(text) else {
        return false;
    };
    if data["ciphertext"].as_str().is_none_or(str::is_empty) {
        return false;
    }
    if [
        "mnemonic",
        "privateKey",
        "sessionKey",
        "master",
        "master_seed",
    ]
    .iter()
    .any(|field| data.get(*field).is_some())
    {
        return false;
    }
    data["format"] == "xian-matrict-wallet-v1"
        || matches!(
            data["kind"].as_str(),
            Some(
                "xian-wallet-backup"
                    | "xian-account-master-encrypted"
                    | "xian-account-backup-encrypted"
            )
        )
}

fn write_file(path: &Path, kind: FileKind, contents: &str) -> Result<(), &'static str> {
    kind.check_size(contents.len() as u64)?;
    match kind {
        FileKind::Backup if !encrypted_backup(contents) => {
            return Err("Expected an encrypted backup.")
        }
        FileKind::Invoice if !contents.starts_with("xmi1:") => {
            return Err("Expected a one-time XIAN invoice.")
        }
        _ => {}
    }
    if !path.is_absolute() || fs::symlink_metadata(path).is_ok_and(|metadata| !metadata.is_file()) {
        return Err(SAVE_ERROR);
    }
    crate::vault::replace(path, contents).map_err(|_| SAVE_ERROR)
}

#[derive(Default)]
pub struct Exports(Mutex<Pending>);

#[derive(Default)]
struct Pending {
    ticket: u32,
    destination: Option<(PathBuf, FileKind, Instant)>,
}

impl Exports {
    fn choose(&self, path: PathBuf, kind: FileKind) -> Result<u32, &'static str> {
        let mut pending = self.0.lock().map_err(|_| SAVE_ERROR)?;
        pending.ticket = pending.ticket.checked_add(1).ok_or(SAVE_ERROR)?;
        pending.destination = Some((path, kind, Instant::now()));
        Ok(pending.ticket)
    }

    // Only the most recent choice is usable, once, immediately after the
    // dialog closes. Sending null cancels if the original screen has closed.
    fn finish(&self, ticket: u32, contents: Option<&str>) -> Result<(), &'static str> {
        let (path, kind, chosen) = {
            let mut pending = self.0.lock().map_err(|_| SAVE_ERROR)?;
            if ticket != pending.ticket {
                return Err(EXPIRED);
            }
            pending.destination.take().ok_or(EXPIRED)?
        };
        if chosen.elapsed() > Duration::from_secs(60) {
            return Err(EXPIRED);
        }
        if let Some(text) = contents {
            write_file(&path, kind, text)?;
        }
        Ok(())
    }
}

#[tauri::command]
pub async fn choose_wallet_export(
    window: WebviewWindow,
    name: String,
) -> Result<Option<u32>, &'static str> {
    let kind = FileKind::for_export(&name)?;
    tauri::async_runtime::spawn_blocking(move || {
        let dialog = kind.file_dialog(&window).set_file_name(name);
        let Some(file) = dialog.blocking_save_file() else {
            return Ok(None);
        };
        let path = file.into_path().map_err(|_| SAVE_ERROR)?;
        window.state::<Exports>().choose(path, kind).map(Some)
    })
    .await
    .map_err(|_| SAVE_ERROR)?
}

#[tauri::command]
pub async fn save_wallet_file(
    window: WebviewWindow,
    ticket: u32,
    contents: Option<String>,
) -> Result<(), &'static str> {
    tauri::async_runtime::spawn_blocking(move || {
        window
            .state::<Exports>()
            .finish(ticket, contents.as_deref())
    })
    .await
    .map_err(|_| SAVE_ERROR)?
}

#[tauri::command]
pub async fn copy_wallet_text(window: WebviewWindow, text: String) -> Result<(), &'static str> {
    // Request exclusion from clipboard history wherever the OS supports it.
    window
        .clipboard()
        .write_secret(text)
        .map_err(|_| CLIPBOARD_ERROR)
}

#[tauri::command]
pub async fn paste_wallet_text(window: WebviewWindow) -> Result<String, &'static str> {
    window.clipboard().read_text().map_err(|_| CLIPBOARD_ERROR)
}

#[cfg(test)]
mod tests;
