//! Linux activation without a session bus. The only sender-visible endpoint is
//! a datagram socket in the private vault directory. No pairing data hits disk.
use std::{
    fs, io,
    os::unix::{fs::FileTypeExt, net::UnixDatagram},
    path::Path,
};

const LIMIT: usize = 8192;

// Only the process holding the vault writer lock can remove a stale socket.
pub fn bind(path: &Path) -> io::Result<UnixDatagram> {
    if path
        .symlink_metadata()
        .is_ok_and(|m| m.file_type().is_socket())
    {
        fs::remove_file(path)?;
    }
    UnixDatagram::bind(path)
}

pub fn notify(path: &Path, mut args: impl Iterator<Item = impl AsRef<str>>) -> io::Result<()> {
    let first = args.next();
    let link = first
        .as_ref()
        .map(AsRef::as_ref)
        .filter(|s| args.next().is_none() && s.len() <= LIMIT && s.starts_with("xianwallet://"))
        .unwrap_or_default();
    let sender = UnixDatagram::unbound()?;
    sender.set_nonblocking(true)?;
    sender.send_to(link.as_bytes(), path)?;
    Ok(())
}

#[cfg(target_os = "linux")]
pub fn listen(socket: UnixDatagram, window: tauri::WebviewWindow) {
    use tauri_plugin_deep_link::DeepLinkExt;
    std::thread::spawn(move || {
        let mut bytes = [0; LIMIT + 1];
        while let Ok(size) = socket.recv(&mut bytes) {
            if size > LIMIT {
                continue;
            }
            if let Ok(link) = std::str::from_utf8(&bytes[..size]) {
                window
                    .deep_link()
                    .handle_cli_arguments(["wallet", link].into_iter());
            }
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn only_a_single_short_link_is_forwarded_to_the_active_wallet() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("activate");
        // The socket from a crashed instance is retried under the wallet lock.
        drop(bind(&path).unwrap());
        let receiver = bind(&path).unwrap();
        receiver
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        let link = "xianwallet://wc?uri=wc%3Afixture";
        for (args, expected) in [
            (vec![link], link),
            (vec![], ""),
            (vec![link, "more"], ""),
            (vec!["https://example.com/"], ""),
            (vec![&"x".repeat(9000)], ""),
        ] {
            notify(&path, args.into_iter()).unwrap();
            let mut buffer = [0; 8193];
            let size = receiver.recv(&mut buffer).unwrap();
            assert_eq!(&buffer[..size], expected.as_bytes());
        }
    }
}
