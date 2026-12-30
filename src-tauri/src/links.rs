use tauri::Url;

// Reject ambiguous and credential-bearing addresses before URL normalization.
fn web_address(input: &str) -> bool {
    let Some((scheme, rest)) = input.split_once("://") else {
        return false;
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    (scheme.eq_ignore_ascii_case("https") || scheme.eq_ignore_ascii_case("http"))
        && !authority.is_empty()
        && !authority.contains('@')
        && !input.contains(|ch: char| ch.is_control() || ch.is_whitespace() || ch == '\\')
}

// Pass only a normalized HTTP(S) URL as one argument to the system browser.
fn browser_url(input: &str) -> Result<Url, &'static str> {
    let invalid = "Invalid web address.";
    if input.len() > 8192 || !web_address(input) {
        return Err(invalid);
    }
    let url = Url::parse(input).map_err(|_| invalid)?;
    if url.host().is_none() || !url.username().is_empty() || url.password().is_some() {
        return Err(invalid);
    }
    Ok(url)
}

#[tauri::command]
pub async fn open_external(url: String) -> Result<(), &'static str> {
    let target = browser_url(&url)?;
    let failed = "Could not open this link in your browser.";
    tauri::async_runtime::spawn_blocking(move || open::that(target.as_str()))
        .await
        .map_err(|_| failed)?
        .map_err(|_| failed)
}

#[cfg(test)]
mod tests {
    use super::browser_url;

    #[test]
    fn opens_only_web_addresses() {
        for url in [
            "https://xian.technology/docs#here",
            "http://127.0.0.1:8080/explorer?tx=a&block=2",
            "http://[::1]:8080/",
            "https://example.com/@test?user=a@b&action=read",
        ] {
            assert_eq!(browser_url(url).unwrap().as_str(), url);
        }
    }

    #[test]
    fn rejects_credentials_controls_and_other_protocols() {
        for url in [
            "mailto:john@example.com",
            "file:///Users",
            "javascript:alert()",
            "xianwallet://wc",
            "-a",
            "--version",
            "https:example.com",
            "https:example.com/://",
            "https:///example.com",
            r"https://example.com\abc",
            "https://@example.com/",
            "https://user@example.com/",
            "https://user:pass@example.com/",
            "https://example.com/\n--arg",
            "https://example.com/\0",
            "https://example.com/ --unsafe",
        ] {
            assert!(browser_url(url).is_err(), "{url}");
        }
    }
}
