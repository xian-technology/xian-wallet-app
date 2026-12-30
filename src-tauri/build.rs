fn main() {
    // Register the app commands with Tauri's ACL, just like plugin commands.
    let commands = tauri_build::AppManifest::new().commands(&[
        "vault_read",
        "vault_write",
        "vault_remove",
        "pick_wallet_file",
        "choose_wallet_export",
        "save_wallet_file",
        "copy_wallet_text",
        "paste_wallet_text",
        "open_external",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands))
        .expect("wallet permissions");
}
