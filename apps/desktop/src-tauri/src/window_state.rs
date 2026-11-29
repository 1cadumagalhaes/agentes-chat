//! The main window as the person left it: size, place, maximized and zoom, kept between launches in
//! `window.json` (the app's config folder). Saved as it moves and resizes (at most every half second), when it
//! is closed and when the app quits. When the app reopens itself (an update, Reopen) its page is kept too, for the
//! reopened app alone (`keep_page`, `take_page`).

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Url};

#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq)]
pub struct Saved {
    /// Logical points of the window's frame.
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub width: Option<f64>,
    pub height: Option<f64>,
    #[serde(default)]
    pub maximized: bool,
    /// Index into the zoom steps (menus.rs).
    pub zoom: Option<usize>,
}

/// When the frame was last written: moving the window sends many events.
#[derive(Default)]
pub struct LastSaved(Mutex<Option<Instant>>);

const EVERY: Duration = Duration::from_millis(500);

fn file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|dir| dir.join("window.json"))
}

pub fn load(app: &AppHandle) -> Saved {
    file(app)
        .and_then(|path| std::fs::read(path).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn write(app: &AppHandle, saved: &Saved) {
    let Some(path) = file(app) else { return };
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(bytes) = serde_json::to_vec(saved) {
        let _ = std::fs::write(path, bytes);
    }
}

/// Changes what is saved (read, change, write), one change at a time: a frame is written from another thread.
pub fn update(app: &AppHandle, change: impl FnOnce(&mut Saved)) {
    static WRITING: Mutex<()> = Mutex::new(());
    let _one = WRITING.lock().unwrap_or_else(|e| e.into_inner());
    let mut saved = load(app);
    let before = saved.clone();
    change(&mut saved);
    if saved != before {
        write(app, &saved);
    }
}

/// The frame as it is now. Full screen or minimized frames aren't kept (the window comes back as it was
/// before); a maximized one keeps its last normal frame. `throttle`: at most every half second.
pub fn remember(window: &tauri::Window, throttle: bool) {
    let app = window.app_handle();
    // Made hidden at login and never shown since: it isn't as the person left it yet (maximized only as it first
    // shows, main_window.rs `first_show`), so what is saved stays.
    if crate::main_window::unshown() {
        return;
    }
    if throttle {
        let last = app.state::<LastSaved>();
        let mut at = last.0.lock().unwrap_or_else(|e| e.into_inner());
        if at.is_some_and(|t| t.elapsed() < EVERY) {
            return;
        }
        *at = Some(Instant::now());
    }
    if crate::main_window::in_full_screen(window) || window.is_minimized().unwrap_or(false) {
        return;
    }
    let maximized = window.is_maximized().unwrap_or(false);
    let scale = window.scale_factor().unwrap_or(1.0);
    let (Ok(position), Ok(size)) = (window.outer_position(), window.inner_size()) else { return };
    let save = move |app: &AppHandle| {
        update(app, |saved| {
            saved.maximized = maximized;
            if !maximized {
                saved.x = Some(f64::from(position.x) / scale);
                saved.y = Some(f64::from(position.y) / scale);
                saved.width = Some(f64::from(size.width) / scale);
                saved.height = Some(f64::from(size.height) / scale);
            }
        })
    };
    // As it moves or resizes, written off the main thread (the file can wait on the disk); closing and quitting
    // write at once, so the frame is there before the app ends.
    if throttle {
        let app = app.clone();
        std::thread::spawn(move || save(&app));
    } else {
        save(app);
    }
}

/// The page kept for the app reopening itself (`keep_page`), in the app's data folder: read once, at the next start.
const PAGE_FILE: &str = "reopen-page.json";
/// The app reopens within seconds of keeping it (an update's install, at most a minute or two); one kept longer ago
/// belongs to an app that never came back, and a later start opens as usual.
const PAGE_WITHIN_SECS: u64 = 10 * 60;

#[derive(Serialize, Deserialize)]
struct KeptPage {
    page: String,
    at: u64,
}

fn page_file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|dir| dir.join(PAGE_FILE))
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// A page the window may open on again: a workspace's page (`/org/…`), by its address alone. Never a sign-in, a
/// hand-over, an invitation or another one-time link (none of them is a workspace's page), and never a query or a
/// fragment, where a code or a token can travel.
pub fn reopenable(url: &Url) -> Option<Url> {
    if !matches!(url.scheme(), "http" | "https") || !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    if url.path().strip_prefix("/org/").is_none_or(str::is_empty) {
        return None;
    }
    let mut page = url.clone();
    page.set_query(None);
    page.set_fragment(None);
    Some(page)
}

/// The app reopens itself (an update, Reopen): the page its window shows, a workspace's page on a server of the app's
/// list, is kept for the reopened app, which opens there instead of where a workspace opens (ADR 0108 §4: reopening
/// isn't opening). Only then: a quit and a later start open as the person chose.
pub fn keep_page(app: &AppHandle) {
    let Some(path) = page_file(app) else { return };
    let page = app
        .get_webview(crate::main_window::LABEL)
        .and_then(|page| page.url().ok())
        .filter(|url| crate::servers::get(app).servers.contains(&url.origin().ascii_serialization()))
        .and_then(|url| reopenable(&url));
    let Some(page) = page else {
        let _ = std::fs::remove_file(path);
        return;
    };
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(bytes) = serde_json::to_vec(&KeptPage { page: page.to_string(), at: now_secs() }) {
        let _ = std::fs::write(path, bytes);
    }
}

/// At the start: the page `keep_page` kept, once (the file goes as it is read), if it was kept recently enough.
pub fn take_page(app: &AppHandle) -> Option<Url> {
    let path = page_file(app)?;
    let bytes = std::fs::read(&path).ok()?;
    let _ = std::fs::remove_file(&path);
    kept_page(&bytes, now_secs())
}

/// The page in a kept file, kept within `PAGE_WITHIN_SECS` of `now` and still one to open again.
fn kept_page(bytes: &[u8], now: u64) -> Option<Url> {
    let kept: KeptPage = serde_json::from_slice(bytes).ok()?;
    if kept.at > now || now - kept.at > PAGE_WITHIN_SECS {
        return None;
    }
    reopenable(&kept.page.parse::<Url>().ok()?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saved_reads_back_and_tolerates_missing_fields() {
        let saved = Saved { x: Some(10.0), y: Some(20.0), width: Some(1200.0), height: Some(780.0), maximized: true, zoom: Some(4) };
        let json = serde_json::to_vec(&saved).unwrap();
        assert_eq!(serde_json::from_slice::<Saved>(&json).unwrap(), saved);
        assert_eq!(serde_json::from_slice::<Saved>(b"{}").unwrap(), Saved::default());
    }

    #[test]
    fn only_a_workspaces_page_opens_again_and_by_its_address_alone() {
        let again = |u: &str| reopenable(&u.parse().unwrap()).map(|u| u.to_string());
        assert_eq!(
            again("https://app.agentes.chat/org/o1/c/c1?m=9#reply").as_deref(),
            Some("https://app.agentes.chat/org/o1/c/c1")
        );
        assert_eq!(again("http://127.0.0.1:4310/org/o1/dm/agent/a1").as_deref(), Some("http://127.0.0.1:4310/org/o1/dm/agent/a1"));
        assert_eq!(again("https://app.agentes.chat/org/o1?as=u2").as_deref(), Some("https://app.agentes.chat/org/o1"));
        for never in [
            "https://app.agentes.chat/",
            "https://app.agentes.chat/login?redirect=%2Forg%2Fo1",
            "http://127.0.0.1:4310/desktop/handover#token=secret",
            "https://app.agentes.chat/desktop/connector?code=x&state=y",
            "https://app.agentes.chat/invite/abc123",
            "https://app.agentes.chat/org/",
            "https://app.agentes.chat/organizations/x",
            "https://someone:pw@app.agentes.chat/org/o1",
            "about:blank",
        ] {
            assert_eq!(again(never), None, "{never}");
        }
    }

    #[test]
    fn a_kept_page_opens_once_soon_after() {
        let file = |page: &str, at: u64| serde_json::to_vec(&KeptPage { page: page.into(), at }).unwrap();
        let now = 1_800_000_000;
        assert_eq!(
            kept_page(&file("https://app.agentes.chat/org/o1/c/c1", now - 40), now).map(|u| u.to_string()),
            Some("https://app.agentes.chat/org/o1/c/c1".to_string())
        );
        // Kept long ago (an app that never came back), or in the future (the clock moved): a start as usual.
        assert_eq!(kept_page(&file("https://app.agentes.chat/org/o1", now - PAGE_WITHIN_SECS - 1), now), None);
        assert_eq!(kept_page(&file("https://app.agentes.chat/org/o1", now + 5), now), None);
        // Never a page that isn't one to open again, whatever wrote the file.
        assert_eq!(kept_page(&file("http://127.0.0.1:4310/desktop/handover#token=x", now), now), None);
        assert_eq!(kept_page(b"not json", now), None);
    }
}
