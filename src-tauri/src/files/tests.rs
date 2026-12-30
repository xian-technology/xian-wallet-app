use super::*;
use tempfile::tempdir;

const TEST_BACKUP: &str = r#"{"version":3,"kind":"xian-wallet-backup","ciphertext":"sealed"}"#;

#[test]
fn export_suggestions_are_file_names_not_paths() {
    for name in [
        "xian-private-wallet.json",
        "xian-wallet-backup-2026-12-30.json",
        "xian-wallet-new-keys-2026-12-30.json",
    ] {
        assert_eq!(FileKind::for_export(name), Ok(FileKind::Backup));
    }
    assert_eq!(
        FileKind::for_export("xian-private-invoice.xmi"),
        Ok(FileKind::Invoice)
    );
    for name in [
        "..",
        "xian-../../wallet.json",
        "xian-fold\\secret.json",
        "/tmp/b.json",
        "xian-foo:bar.json",
        "xian-.txt",
        "xian-no-extension",
        "xian-file.json.exe",
    ] {
        assert!(FileKind::for_export(name).is_err());
    }
}

#[test]
fn imported_files_are_bounded_by_bytes_and_regular_utf8_only() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("chosen.xmi");
    assert!(read_file(dir.path(), FileKind::Backup).is_err());
    assert!(read_file(&path, FileKind::Invoice).is_err());
    fs::write(&path, vec![0xff]).unwrap();
    assert!(read_file(&path, FileKind::Backup).is_err());
    fs::write(&path, "").unwrap();
    assert!(read_file(&path, FileKind::Invoice).is_err());
    let exact = "é".repeat(16_384);
    fs::write(&path, &exact).unwrap();
    let picked = read_file(&path, FileKind::Invoice).unwrap();
    assert_eq!(picked.name, "chosen.xmi");
    assert_eq!(picked.contents, exact);
    fs::write(&path, format!("{exact}!")).unwrap();
    assert!(read_file(&path, FileKind::Invoice).is_err());
    assert!(read_file(&path, FileKind::Backup).is_ok());
    fs::File::create(&path)
        .unwrap()
        .set_len(96 * 1024 * 1024 + 1)
        .unwrap();
    assert!(read_file(&path, FileKind::Backup).is_err());
}

#[test]
fn cancellation_replay_and_stale_dialogs_cannot_write() {
    let state = Exports::default();
    let dir = tempdir().unwrap();
    let path = dir.path().join("wallet.json");
    let ticket = || state.choose(path.clone(), FileKind::Backup).unwrap();
    let first = ticket();
    let second = ticket();
    assert!(state.finish(first, Some(TEST_BACKUP)).is_err());
    state.finish(second, None).unwrap();
    assert!(state.finish(second, Some(TEST_BACKUP)).is_err());
    let expired = ticket();
    state.0.lock().unwrap().destination.as_mut().unwrap().2 -= Duration::from_secs(61);
    assert!(state.finish(expired, Some(TEST_BACKUP)).is_err());
    assert!(!path.exists());
    let committed = ticket();
    state.finish(committed, Some(TEST_BACKUP)).unwrap();
    assert!(state.finish(committed, Some(TEST_BACKUP)).is_err());
    assert_eq!(fs::read_to_string(path).unwrap(), TEST_BACKUP);
}

#[test]
fn backs_up_known_formats_and_never_clobbers_on_invalid_input() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("backup.json");
    for backup in [
        TEST_BACKUP,
        r#"{"kind":"xian-account-master-encrypted","ciphertext":"sealed"}"#,
        r#"{"kind":"xian-account-backup-encrypted","ciphertext":"sealed"}"#,
        r#"{"format":"xian-matrict-wallet-v1","ciphertext":"sealed"}"#,
    ] {
        write_file(&path, FileKind::Backup, backup).unwrap();
        assert_eq!(read_file(&path, FileKind::Backup).unwrap().contents, backup);
    }
    for bad in [
        "",
        "not a backup",
        "{}",
        r#"{"kind":"xian-wallet-backup","mnemonic":"secret"}"#,
        r#"{"kind":"xian-wallet-backup","ciphertext":"sealed","mnemonic":"secret"}"#,
        r#"{"format":"unexpected","ciphertext":"sealed"}"#,
        r#"{"kind":"xian-wallet-backup","ciphertext":""}"#,
        "xmi1:invoice",
    ] {
        assert!(write_file(&path, FileKind::Backup, bad).is_err());
    }
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    assert_eq!(
        fs::read_to_string(path).unwrap(),
        r#"{"format":"xian-matrict-wallet-v1","ciphertext":"sealed"}"#
    );
}

#[test]
fn invoices_are_saved_as_text_with_the_same_limit_as_import() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("invoice.xmi");
    let invoice = format!("xmi1:{}", "a".repeat(32768 - 5));
    write_file(&path, FileKind::Invoice, &invoice).unwrap();
    assert!(write_file(&path, FileKind::Invoice, &format!("{invoice}a")).is_err());
    assert!(write_file(&path, FileKind::Invoice, TEST_BACKUP).is_err());
    assert_eq!(fs::read_to_string(path).unwrap(), invoice);
}

#[cfg(unix)]
#[test]
fn files_are_private_and_not_redirected_through_symlinks() {
    use std::os::unix::fs::{symlink, PermissionsExt};
    let dir = tempdir().unwrap();
    let path = dir.path().join("original.json");
    let link = dir.path().join("alias.json");
    write_file(&path, FileKind::Backup, TEST_BACKUP).unwrap();
    assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o077, 0);
    symlink(&path, &link).unwrap();
    assert!(read_file(&link, FileKind::Backup).is_err());
    assert!(write_file(&link, FileKind::Backup, TEST_BACKUP).is_err());
    assert!(link.is_symlink());
}
