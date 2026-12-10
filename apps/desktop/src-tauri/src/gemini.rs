use serde::Deserialize;

pub const URL: &str = "https://gemini.google.com/app";

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub on_undock: Undock,
    pub split_preset: Split,
    pub auto_fullscreen_on_dispatch: bool,
    pub preferred_browser_profile: Option<String>,
}

#[derive(Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Undock {
    #[default]
    Minimize,
    KeepBehind,
    LeaveOpen,
}

#[derive(Clone, Copy, Default, Deserialize)]
pub enum Split {
    #[default]
    #[serde(rename = "auto")]
    Auto,
    #[serde(rename = "58_42")]
    Wide,
    #[serde(rename = "50_50")]
    Equal,
    #[serde(rename = "65_35")]
    Focus,
}

#[cfg(windows)]
pub use win::{alive, dock, undock};

#[cfg(windows)]
mod win {
    use super::{Settings, Split, Undock, URL};
    use std::os::windows::ffi::OsStringExt;
    use std::os::windows::process::CommandExt;
    use std::path::{Path, PathBuf};
    use std::process::{Command, Stdio};
    use std::thread;
    use std::time::{Duration, Instant};
    use windows_sys::core::BOOL;
    use windows_sys::Win32::Foundation::{CloseHandle, HWND, LPARAM, RECT};
    use windows_sys::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS};
    use windows_sys::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows_sys::Win32::System::Registry::{
        RegGetValueW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ,
    };
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, CREATE_NO_WINDOW,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows_sys::Win32::UI::HiDpi::GetDpiForWindow;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowRect, GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible,
        IsZoomed, SetWindowPos, ShowWindow, HWND_BOTTOM, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
        SWP_NOZORDER, SW_MAXIMIZE, SW_MINIMIZE, SW_RESTORE,
    };

    pub struct Docked {
        desktop: isize,
        browser: BrowserWindow,
        browser_path: PathBuf,
        original: RECT,
        maximized: bool,
    }

    #[derive(Clone, Copy, PartialEq)]
    struct BrowserWindow {
        hwnd: isize,
        pid: u32,
    }

    fn wide(value: &str) -> Vec<u16> {
        value.encode_utf16().chain([0]).collect()
    }

    fn registry(root: HKEY, key: &str, name: Option<&str>) -> Option<std::ffi::OsString> {
        let key = wide(key);
        let name = name.map(wide);
        let mut data = [0u16; 2048];
        let mut bytes = std::mem::size_of_val(&data) as u32;
        // SAFETY: buffers are writable and the key/value pointers are null-terminated.
        let code = unsafe {
            RegGetValueW(
                root,
                key.as_ptr(),
                name.as_ref().map_or(std::ptr::null(), |name| name.as_ptr()),
                RRF_RT_REG_SZ,
                std::ptr::null_mut(),
                data.as_mut_ptr().cast(),
                &mut bytes,
            )
        };
        (code == 0 && bytes >= 2)
            .then(|| std::ffi::OsString::from_wide(&data[..(bytes as usize / 2) - 1]))
    }

    fn default_browser() -> Option<PathBuf> {
        let prog = registry(
            HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice",
            Some("ProgId"),
        )?;
        let prog = prog.to_str()?.split('.').next()?.to_ascii_lowercase();
        let name = match prog.as_str() {
            "msedgehtm" => "msedge.exe",
            "chromehtml" => "chrome.exe",
            "bravehtml" => "brave.exe",
            "vivaldihtm" => "vivaldi.exe",
            "chromiumhtml" => "chromium.exe",
            _ => return None,
        };
        browser_executable(name)
    }

    fn browser_executable(name: &str) -> Option<PathBuf> {
        let key = format!(r"Software\Microsoft\Windows\CurrentVersion\App Paths\{name}");
        [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE]
            .into_iter()
            .filter_map(|root| registry(root, &key, None))
            .map(PathBuf::from)
            .find(|path| {
                path.is_absolute()
                    && path.is_file()
                    && path
                        .file_name()
                        .is_some_and(|part| part.eq_ignore_ascii_case(name))
            })
    }

    fn pwa_browser(app_id: &str) -> Option<&'static str> {
        // Chromium's published identifiers for the manually installed and managed Gemini PWA.
        const GEMINI_IDS: [&str; 2] = [
            "caidcmannjgahlnbpmidmiecjcoiiigg",
            "gdfaincndogidkdcdkhapmbffkckdkhn",
        ];
        let (publisher, id) = app_id.split_once("._crx_")?;
        if !GEMINI_IDS.contains(&id) {
            return None;
        }
        match publisher {
            "Chrome" => Some("chrome.exe"),
            "MSEdge" => Some("msedge.exe"),
            "Brave" => Some("brave.exe"),
            "Vivaldi" => Some("vivaldi.exe"),
            "Chromium" => Some("chromium.exe"),
            _ => None,
        }
    }

    fn installed_pwa() -> Option<(PathBuf, Command)> {
        let windows = PathBuf::from(std::env::var_os("SystemRoot")?);
        let mut query = Command::new(windows.join(r"System32\WindowsPowerShell\v1.0\powershell.exe"))
            .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "Get-StartApps -Name '*Gemini*' | Where-Object { $_.Name -in @('Gemini','Google Gemini') } | Select-Object -First 8 -ExpandProperty AppID"])
            .creation_flags(CREATE_NO_WINDOW).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
        let deadline = Instant::now() + Duration::from_secs(3);
        loop {
            if let Some(status) = query.try_wait().ok()? {
                if !status.success() {
                    return None;
                }
                break;
            }
            if Instant::now() >= deadline {
                let _ = query.kill();
                let _ = query.wait();
                return None;
            }
            thread::sleep(Duration::from_millis(40));
        }
        let output = query.wait_with_output().ok()?;
        let stdout = String::from_utf8(output.stdout).ok()?;
        let choices: Vec<_> = stdout
            .lines()
            .filter_map(|line| {
                let id = line.trim();
                let exe = browser_executable(pwa_browser(id)?)?;
                Some((id, exe))
            })
            .collect();
        let [(id, executable)] = choices.as_slice() else {
            return None;
        };
        let mut launch = Command::new(windows.join("explorer.exe"));
        launch.arg(format!(r"shell:AppsFolder\{id}"));
        Some((executable.clone(), launch))
    }

    fn executable(pid: u32) -> Option<PathBuf> {
        let mut path = [0u16; 2048];
        let mut count = path.len() as u32;
        // SAFETY: the kernel handle is released on every branch after acquisition.
        unsafe {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if process.is_null() {
                return None;
            }
            let found = QueryFullProcessImageNameW(process, 0, path.as_mut_ptr(), &mut count);
            CloseHandle(process);
            (found != 0)
                .then(|| PathBuf::from(std::ffi::OsString::from_wide(&path[..count as usize])))
        }
    }

    fn same_path(a: &Path, b: &Path) -> bool {
        a.to_string_lossy()
            .eq_ignore_ascii_case(&b.to_string_lossy())
    }

    fn windows_matching(browser: &Path) -> Vec<BrowserWindow> {
        struct Search<'a> {
            path: &'a Path,
            found: Vec<BrowserWindow>,
        }
        unsafe extern "system" fn visit(hwnd: HWND, data: LPARAM) -> BOOL {
            // SAFETY: EnumWindows calls synchronously while the caller owns Search.
            let search = unsafe { &mut *(data as *mut Search<'_>) };
            let mut title = [0u16; 256];
            let mut pid = 0;
            unsafe {
                if IsWindowVisible(hwnd) == 0 {
                    return 1;
                }
                let size = GetWindowTextW(hwnd, title.as_mut_ptr(), title.len() as i32);
                if size <= 0
                    || !String::from_utf16_lossy(&title[..size as usize])
                        .to_lowercase()
                        .contains("gemini")
                {
                    return 1;
                }
                GetWindowThreadProcessId(hwnd, &mut pid);
            }
            if executable(pid).is_some_and(|path| same_path(&path, search.path)) {
                search.found.push(BrowserWindow {
                    hwnd: hwnd as isize,
                    pid,
                });
            }
            1
        }
        let mut search = Search {
            path: browser,
            found: Vec::new(),
        };
        // SAFETY: Search is valid until this synchronous enumeration returns.
        unsafe { EnumWindows(Some(visit), std::ptr::addr_of_mut!(search) as LPARAM) };
        search.found
    }

    fn rect(hwnd: HWND) -> Result<RECT, String> {
        let mut rect = RECT::default();
        // SAFETY: Win32 validates the window and writes to the local RECT.
        let found = unsafe { GetWindowRect(hwnd, &mut rect) };
        if found == 0 {
            Err("The native window is unavailable".into())
        } else {
            Ok(rect)
        }
    }

    fn position(hwnd: HWND, target: RECT, compensate: bool) -> Result<(), String> {
        let mut window = target;
        if compensate {
            let outer = rect(hwnd)?;
            let mut frame = RECT::default();
            // SAFETY: frame has the size required for this DWM attribute.
            let status = unsafe {
                DwmGetWindowAttribute(
                    hwnd,
                    DWMWA_EXTENDED_FRAME_BOUNDS as u32,
                    std::ptr::addr_of_mut!(frame).cast(),
                    std::mem::size_of::<RECT>() as u32,
                )
            };
            if status == 0 {
                window.left += outer.left - frame.left;
                window.top += outer.top - frame.top;
                window.right += outer.right - frame.right;
                window.bottom += outer.bottom - frame.bottom;
            }
        }
        // SAFETY: dimensions derive from a monitor work area. No cross-process parenting.
        let ok = unsafe {
            SetWindowPos(
                hwnd,
                std::ptr::null_mut(),
                window.left,
                window.top,
                window.right - window.left,
                window.bottom - window.top,
                SWP_NOACTIVATE | SWP_NOZORDER,
            )
        };
        if ok == 0 {
            Err("Windows could not position the dock".into())
        } else {
            Ok(())
        }
    }

    fn split(work: RECT, dpi: u32, preset: Split) -> (RECT, RECT) {
        let width = work.right - work.left;
        let percent = match preset {
            Split::Auto if i64::from(width) * 96 >= i64::from(dpi.max(96)) * 1600 => 58,
            Split::Auto => 52,
            Split::Wide => 58,
            Split::Equal => 50,
            Split::Focus => 65,
        };
        let edge = work.left + width * percent / 100;
        (
            RECT {
                right: edge,
                ..work
            },
            RECT { left: edge, ..work },
        )
    }

    pub fn dock(desktop: isize, settings: &Settings) -> Result<Docked, String> {
        let (path, mut launch) = if let Some(pwa) = settings
            .preferred_browser_profile
            .is_none()
            .then(installed_pwa)
            .flatten()
        {
            pwa
        } else {
            let path =
                default_browser().ok_or("The default browser does not support the Gemini Dock")?;
            let mut launch = Command::new(&path);
            launch.arg(format!("--app={URL}"));
            (path, launch)
        };
        let before = windows_matching(&path);
        launch.creation_flags(CREATE_NO_WINDOW);
        if let Some(profile) = &settings.preferred_browser_profile {
            if profile.is_empty()
                || profile.len() > 64
                || !profile
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b' ' || b == b'-' || b == b'_')
            {
                return Err("The browser profile name is invalid".into());
            }
            launch.arg(format!("--profile-directory={profile}"));
        }
        launch.spawn().map_err(|e| e.to_string())?;
        let deadline = Instant::now() + Duration::from_secs(8);
        let browser = loop {
            let new = windows_matching(&path)
                .into_iter()
                .filter(|candidate| !before.contains(candidate))
                .collect::<Vec<_>>();
            if let [only] = new.as_slice() {
                break *only;
            }
            if Instant::now() >= deadline || new.len() > 1 {
                return Err("A unique Gemini browser window could not be verified".into());
            }
            thread::sleep(Duration::from_millis(150));
        };
        let desktop_hwnd = desktop as HWND;
        // SAFETY: desktop HWND came from the main Tauri window.
        let (work, dpi, maximized) = unsafe {
            let monitor = MonitorFromWindow(desktop_hwnd, MONITOR_DEFAULTTONEAREST);
            let mut info = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                ..std::mem::zeroed()
            };
            if GetMonitorInfoW(monitor, &mut info) == 0 {
                return Err("The monitor work area is unavailable".into());
            }
            (
                info.rcWork,
                GetDpiForWindow(desktop_hwnd),
                IsZoomed(desktop_hwnd) != 0,
            )
        };
        let (left, right) = split(work, dpi, settings.split_preset);
        if i64::from(left.right - left.left) * 96 < i64::from(dpi.max(96)) * 640
            || right.right - right.left < 360
        {
            return Err("The monitor is too narrow to dock both windows".into());
        }
        unsafe { ShowWindow(desktop_hwnd, SW_RESTORE) };
        let original = rect(desktop_hwnd)?;
        unsafe { ShowWindow(browser.hwnd as HWND, SW_RESTORE) };
        if let Err(error) = position(desktop_hwnd, left, true)
            .and_then(|()| position(browser.hwnd as HWND, right, true))
        {
            let _ = position(desktop_hwnd, original, false);
            if maximized {
                unsafe { ShowWindow(desktop_hwnd, SW_MAXIMIZE) };
            }
            return Err(error);
        }
        Ok(Docked {
            desktop,
            browser,
            browser_path: path,
            original,
            maximized,
        })
    }

    pub fn alive(dock: &Docked) -> bool {
        windows_matching(&dock.browser_path).contains(&dock.browser)
    }

    pub fn undock(dock: Docked, mode: Undock, maximize: bool) {
        if alive(&dock) {
            let hwnd = dock.browser.hwnd as HWND;
            // SAFETY: this is the validated Gemini window, with unchanged PID and executable.
            unsafe {
                match mode {
                    Undock::Minimize => {
                        ShowWindow(hwnd, SW_MINIMIZE);
                    }
                    Undock::KeepBehind => {
                        SetWindowPos(
                            hwnd,
                            HWND_BOTTOM,
                            0,
                            0,
                            0,
                            0,
                            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                        );
                    }
                    Undock::LeaveOpen => {}
                }
            }
        }
        let _ = position(dock.desktop as HWND, dock.original, false);
        if maximize || dock.maximized {
            unsafe { ShowWindow(dock.desktop as HWND, SW_MAXIMIZE) };
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        #[test]
        fn recognizes_only_supported_gemini_app_ids() {
            assert_eq!(
                pwa_browser("Chrome._crx_caidcmannjgahlnbpmidmiecjcoiiigg"),
                Some("chrome.exe")
            );
            assert_eq!(
                pwa_browser("MSEdge._crx_gdfaincndogidkdcdkhapmbffkckdkhn"),
                Some("msedge.exe")
            );
            assert!(pwa_browser("Unknown._crx_caidcmannjgahlnbpmidmiecjcoiiigg").is_none());
            assert!(pwa_browser("Chrome._crx_caidcmannjgahlnbpmidmiecjcoiiigga").is_none());
        }

        #[test]
        fn splits_per_monitor_work_area_and_dpi() {
            let work = RECT {
                left: -1920,
                top: 32,
                right: 0,
                bottom: 1080,
            };
            let (a, b) = split(work, 120, Split::Auto);
            assert_eq!(a.right, -922);
            assert_eq!(a.right, b.left);
            assert_eq!(b.bottom, 1080);
            assert_eq!(split(work, 96, Split::Auto).0.right, -807);
        }
    }
}

#[cfg(windows)]
pub type DockState = tokio::sync::Mutex<Option<win::Docked>>;

#[cfg(not(windows))]
pub type DockState = ();
