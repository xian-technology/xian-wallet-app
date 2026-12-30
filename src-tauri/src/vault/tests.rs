use super::*;
use serde_json::json;
use tempfile::tempdir;

fn valid_wallet() -> Value {
    let sealed = json!({
        "algorithm": "AES-GCM", "keySource": "wallet-session-key", "iv": "opaque", "ciphertext": "sealed"
    }).to_string();
    json!({
        "walletEncryption":{"version":1,"algorithm":"PBKDF2-SHA256","iterations":600000,"salt":"opaque"},
        "publicKey":"", "encryptedPrivateKey":"", "seedSource":"privateKey",
        "accounts":[{"index":0, "name":"Test","publicKey":"address","encryptedPrivateKey":sealed}],
        "networkPresets":[{"id":"local","rpcUrl":"http://127.0.0.1:26657"}],
        "activeNetworkId":"local", "rpcUrl":"http://127.0.0.1:26657", "watchedAssets":[]
    })
}

#[test]
fn round_trip_persists_across_restart_and_remove_is_idempotent() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("wallet");
    let vault = Vault::new(path.clone()).unwrap();
    assert!(vault.read(WALLET).unwrap().is_none());
    let wallet = valid_wallet().to_string();
    vault.write(WALLET, &wallet).unwrap();
    drop(vault);
    let reopened = Vault::new(path.clone()).unwrap();
    assert_eq!(reopened.read(WALLET).unwrap(), Some(wallet));
    reopened.write("xian_contacts", "[]").unwrap();
    reopened.write("xian_contacts", "[1]").unwrap();
    assert_eq!(reopened.read("xian_contacts").unwrap().unwrap(), "[1]");
    reopened.remove(WALLET).unwrap();
    reopened.remove(WALLET).unwrap();
    assert_eq!(fs::read_dir(path).unwrap().count(), 2);
}

#[test]
fn refuses_paths_session_keys_and_unsealed_secret_fields() {
    let dir = tempdir().unwrap();
    let vault = Vault::new(dir.path().to_owned()).unwrap();
    for key in [
        "../other",
        "xian_contacts/../wallet",
        "xian_unlocked_session",
        "xian_biometric_session_key",
        "/etc/passwd",
    ] {
        assert!(vault.write(key, "{}").is_err());
        assert!(vault.read(key).is_err());
        assert!(vault.remove(key).is_err());
    }
    for key in [
        "privateKey",
        "mnemonic",
        "sessionKey",
        "encryptedPrivateKey",
        "encryptedMnemonic",
    ] {
        let mut wallet = valid_wallet();
        wallet[key] = json!("plaintext");
        assert!(vault.write(WALLET, &wallet.to_string()).is_err());
    }
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
}

#[test]
fn damaged_or_incompatible_wallet_cannot_be_overwritten_or_removed() {
    let dir = tempdir().unwrap();
    let vault = Vault::new(dir.path().to_owned()).unwrap();
    let path = dir.path().join(WALLET);
    for broken in [
        "",
        "null",
        "{",
        "{}",
        r#"{"version":0}"#,
        r#"{"version":2}"#,
        r#"{"walletEncryption":{"version":2}}"#,
    ] {
        fs::write(&path, broken).unwrap();
        if broken.contains(":2") {
            // Let the shared reader display its update screen.
            assert_eq!(vault.read(WALLET).unwrap().unwrap(), broken);
        } else {
            assert!(vault.read(WALLET).is_err());
        }
        assert!(vault.write(WALLET, &valid_wallet().to_string()).is_err());
        assert!(vault.remove(WALLET).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), broken);
    }
}

#[cfg(unix)]
#[test]
fn protects_directory_and_records_and_refuses_symlinks() {
    use std::os::unix::fs::{symlink, PermissionsExt};
    let temp = tempdir().unwrap();
    let path = temp.path().join("vault");
    let vault = Vault::new(path.clone()).unwrap();
    vault.write("xian_prefs", "{}").unwrap();
    for file in [&path, &path.join("xian_prefs")] {
        assert_eq!(fs::metadata(file).unwrap().permissions().mode() & 0o077, 0);
    }
    symlink(path.join("xian_prefs"), path.join(WALLET)).unwrap();
    assert!(vault.read(WALLET).is_err());
    assert!(vault.write(WALLET, &valid_wallet().to_string()).is_err());
    assert!(vault.remove(WALLET).is_err());
    symlink(path, temp.path().join("alias")).unwrap();
    assert!(Vault::new(temp.path().join("alias")).is_err());
}

#[test]
fn rejects_partial_records_and_preserves_previous_data() {
    let dir = tempdir().unwrap();
    let vault = Vault::new(dir.path().to_owned()).unwrap();
    let original = valid_wallet().to_string();
    vault.write(WALLET, &original).unwrap();
    for field in [
        "/accounts/0/encryptedPrivateKey",
        "/walletEncryption/salt",
        "/walletEncryption/iterations",
        "/networkPresets/0",
    ] {
        let mut wallet = valid_wallet();
        *wallet.pointer_mut(field).unwrap() = json!("");
        assert!(vault.write(WALLET, &wallet.to_string()).is_err(), "{field}");
        assert_eq!(vault.read(WALLET).unwrap().unwrap(), original);
    }
    let mut wallet = valid_wallet();
    wallet["seedSource"] = json!("mnemonic");
    assert!(vault.write(WALLET, &wallet.to_string()).is_err());
    assert_eq!(vault.read(WALLET).unwrap().unwrap(), original);
}

#[test]
fn cannot_treat_a_missing_vault_directory_as_an_empty_wallet() {
    let dir = tempdir().unwrap();
    let mut vault = Vault::new(dir.path().join("vault")).unwrap();
    // Windows refuses to rename a directory containing an open lock file.
    // Simulate an unavailable mount without releasing the writer lock.
    let missing = dir.path().join("missing");
    *vault.directory.get_mut().unwrap() = missing.clone();
    assert!(vault.read(WALLET).is_err());
    assert!(vault.write(WALLET, &valid_wallet().to_string()).is_err());
    assert!(vault.remove(WALLET).is_err());
    assert!(!missing.exists());
}

#[test]
fn prevents_concurrent_writers_until_the_first_wallet_closes() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("vault");
    let writer = Vault::new(path.clone()).unwrap();
    assert!(matches!(Vault::new(path.clone()), Err(e) if e.kind() == io::ErrorKind::WouldBlock));
    drop(writer);
    assert!(Vault::new(path).is_ok());
}
