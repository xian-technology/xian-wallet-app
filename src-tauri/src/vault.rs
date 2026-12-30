//! The shared controller encrypts accounts before writing. The desktop host
//! only accepts named wallet records. Session secrets have no file here.
use serde_json::Value;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

#[cfg(test)]
mod tests;

const WALLET: &str = "xian_wallet_state";
const MAX_BYTES: u64 = 64 * 1024 * 1024;
const STORAGE_ERROR: &str = "Cannot access wallet data.";

fn invalid() -> io::Error {
    io::Error::from(io::ErrorKind::InvalidData)
}

fn record(key: &str) -> io::Result<&str> {
    match key {
        WALLET
        | "xian_contacts"
        | "xian_dex_availability"
        | "xian_remembered_names"
        | "xian_sent_for_sites"
        | "xian_prefs"
        | "xian_local_activity"
        | "xian_pending_sends"
        | "xian_biometric_enabled" => Ok(key),
        _ => Err(invalid()),
    }
}

fn sealed(value: &Value) -> bool {
    let Some(text) = value.as_str() else {
        return false;
    };
    let Ok(data) = serde_json::from_str::<Value>(text) else {
        return false;
    };
    data["algorithm"] == "AES-GCM"
        && data["keySource"] == "wallet-session-key"
        && data["iv"].as_str().is_some_and(|s| !s.is_empty())
        && data["ciphertext"].as_str().is_some_and(|s| !s.is_empty())
}

fn account_ok(account: &Value) -> bool {
    let new_account = &account["newAccount"];
    account["index"].is_u64()
        && account["name"].is_string()
        && account["publicKey"].is_string()
        && sealed(&account["encryptedPrivateKey"])
        && account.get("privateKey").is_none()
        && (new_account.is_null() || sealed(&new_account["encryptedSeed"]))
}

fn encryption_ok(kdf: &Value) -> bool {
    kdf["version"] == 1
        && kdf["algorithm"] == "PBKDF2-SHA256"
        && kdf["iterations"].as_u64().is_some_and(|n| n > 0)
        && kdf["salt"].as_str().is_some_and(|s| !s.is_empty())
}

fn secrets_ok(data: &Value) -> bool {
    let source_ok = match data["seedSource"].as_str() {
        Some("mnemonic") => sealed(&data["encryptedMnemonic"]),
        Some("privateKey") => data.get("encryptedMnemonic").is_none(),
        _ => false,
    };
    source_ok
        && (data["encryptedPrivateKey"] == "" || sealed(&data["encryptedPrivateKey"]))
        && data.get("encryptedAccountVault").is_none_or(sealed)
        && ["privateKey", "mnemonic", "sessionKey"]
            .iter()
            .all(|field| data.get(*field).is_none())
}

fn settings_ok(data: &Value) -> bool {
    data["networkPresets"].as_array().is_some_and(|items| {
        !items.is_empty()
            && items
                .iter()
                .all(|n| n["id"].is_string() && n["rpcUrl"].is_string())
    }) && data["watchedAssets"].is_array()
        && data["activeNetworkId"].is_string()
        && data["rpcUrl"].is_string()
}

fn wallet_ok(data: &Value) -> bool {
    data.get("version").is_none_or(|v| v == 1)
        && encryption_ok(&data["walletEncryption"])
        && secrets_ok(data)
        && settings_ok(data)
        && data["accounts"]
            .as_array()
            .is_some_and(|items| !items.is_empty() && items.iter().all(account_ok))
}

// A newer version must reach the shared update screen, but never be
// overwritten. A broken wallet must not be interpreted as a fresh install.
fn validate_wallet(text: &str, allow_newer: bool) -> io::Result<()> {
    let data: Value = serde_json::from_str(text).map_err(|_| invalid())?;
    let newer = [&data["version"], &data["walletEncryption"]["version"]]
        .iter()
        .any(|v| v.as_u64().is_some_and(|n| n > 1));
    if (allow_newer && newer) || wallet_ok(&data) {
        Ok(())
    } else {
        Err(invalid())
    }
}

fn ensure_directory(path: &Path) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.recursive(true).create(path)?;
    if !path.symlink_metadata()?.is_dir() {
        return Err(invalid());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

// The temporary file lives in the same private directory, so replacing an
// existing record cannot leave a partial wallet after a crash.
pub(crate) fn replace(path: &Path, text: &str) -> io::Result<()> {
    let mut file = tempfile::NamedTempFile::new_in(path.parent().ok_or_else(invalid)?)?;
    file.write_all(text.as_bytes())?;
    file.as_file().sync_all()?;
    file.persist(path)?;
    sync_parent(path)
}

fn sync_parent(_path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    File::open(_path.parent().ok_or_else(invalid)?)?.sync_all()?;
    Ok(())
}

fn read_record(path: &Path) -> io::Result<Option<String>> {
    match path.symlink_metadata() {
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(err) => return Err(err),
        Ok(info) if !info.is_file() || info.len() > MAX_BYTES => return Err(invalid()),
        _ => {}
    }
    let mut text = String::new();
    if File::open(path)?
        .take(MAX_BYTES + 1)
        .read_to_string(&mut text)?
        > MAX_BYTES as usize
    {
        return Err(invalid());
    }
    Ok(Some(text))
}

pub struct Vault {
    directory: Mutex<PathBuf>,
    // Held even if the desktop's instance notification service is unavailable.
    _writer: File,
}

impl Vault {
    pub fn new(path: PathBuf) -> io::Result<Self> {
        ensure_directory(&path)?;
        let writer = File::options()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(path.join(".writer"))?;
        writer.try_lock()?;
        Ok(Self {
            directory: Mutex::new(path),
            _writer: writer,
        })
    }

    fn directory(&self) -> io::Result<MutexGuard<'_, PathBuf>> {
        let dir = self.directory.lock().map_err(|_| invalid())?;
        if !dir.symlink_metadata()?.is_dir() {
            return Err(invalid());
        }
        Ok(dir)
    }

    fn read(&self, key: &str) -> io::Result<Option<String>> {
        let dir = self.directory()?;
        let text = read_record(&dir.join(record(key)?))?;
        if let (WALLET, Some(value)) = (key, &text) {
            validate_wallet(value, true)?;
        }
        Ok(text)
    }

    fn write(&self, key: &str, value: &str) -> io::Result<()> {
        if value.len() > MAX_BYTES as usize || key == "xian_biometric_enabled" {
            return Err(invalid());
        }
        if key == WALLET {
            validate_wallet(value, false)?;
        }
        self.change(key, |path| replace(path, value))
    }

    fn remove(&self, key: &str) -> io::Result<()> {
        self.change(key, |path| match fs::remove_file(path) {
            Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(()),
            result => result.and_then(|()| sync_parent(path)),
        })
    }

    fn change(&self, key: &str, apply: impl FnOnce(&Path) -> io::Result<()>) -> io::Result<()> {
        let dir = self.directory()?;
        let path = dir.join(record(key)?);
        if let (WALLET, Some(old)) = (key, read_record(&path)?) {
            validate_wallet(&old, false)?;
        }
        apply(&path)
    }
}

#[tauri::command]
pub async fn vault_read(
    vault: tauri::State<'_, Vault>,
    key: String,
) -> Result<Option<String>, &'static str> {
    vault.read(&key).map_err(|_| STORAGE_ERROR)
}

#[tauri::command]
pub async fn vault_write(
    vault: tauri::State<'_, Vault>,
    key: String,
    value: String,
) -> Result<(), &'static str> {
    vault.write(&key, &value).map_err(|_| STORAGE_ERROR)
}

#[tauri::command]
pub async fn vault_remove(vault: tauri::State<'_, Vault>, key: String) -> Result<(), &'static str> {
    vault.remove(&key).map_err(|_| STORAGE_ERROR)
}
