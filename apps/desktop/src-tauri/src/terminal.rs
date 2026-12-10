#[cfg(windows)]
use std::sync::Mutex;

#[derive(Default)]
pub struct TerminalState {
    #[cfg(windows)]
    session: Mutex<Option<(String, windows::Session)>>,
}

#[cfg(windows)]
pub enum Interaction {
    Running,
    Exited,
    Failed,
}

#[derive(serde::Deserialize)]
pub struct Launch {
    pub id: String,
    executable: std::path::PathBuf,
    args: Vec<String>,
    env: std::collections::HashMap<String, String>,
}

impl TerminalState {
    pub fn close(&self) {
        #[cfg(windows)]
        if let Ok(mut session) = self.session.lock() {
            let old = session.take();
            drop(session);
            if let Some(old) = old {
                // Closing ConPTY can wait for its output reader to drain.
                tauri::async_runtime::spawn_blocking(move || drop(old));
            }
        }
    }
}

#[cfg(windows)]
mod windows {
    use crate::core_supervisor::strip_windows_verbatim_prefix;
    use crate::job_object::KillOnCloseJob;
    use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
    use std::io::{Read, Write};
    use std::path::{Path, PathBuf};
    use std::sync::{mpsc, Arc, Mutex};
    use std::thread;

    const OUTPUT_LIMIT: usize = 256 * 1024;

    #[derive(Default, serde::Serialize)]
    pub struct Output {
        pub bytes: Vec<u8>,
        pub truncated: bool,
        pub ended: bool,
    }

    pub struct Session {
        _job: KillOnCloseJob,
        input: mpsc::SyncSender<Vec<u8>>,
        master: Box<dyn MasterPty + Send>,
        output: Arc<Mutex<Output>>,
        child: Mutex<Box<dyn Child + Send + Sync>>,
    }

    impl Session {
        pub fn start(
            root: &Path,
            cols: u16,
            rows: u16,
            launch: Option<super::Launch>,
        ) -> Result<Self, String> {
            let command = if let Some(launch) = launch {
                if !launch.executable.is_absolute()
                    || launch
                        .executable
                        .extension()
                        .is_none_or(|ext| !ext.eq_ignore_ascii_case("exe"))
                {
                    return Err("The harness executable is unavailable".into());
                }
                let mut command = CommandBuilder::new(launch.executable);
                command.args(launch.args);
                command.env_clear();
                for (key, value) in launch.env {
                    command.env(key, value);
                }
                command
            } else {
                let path = std::env::var_os("SystemRoot")
                    .map(PathBuf::from)
                    .ok_or_else(|| "Windows system directory is unavailable".to_string())?
                    .join("System32")
                    .join("cmd.exe");
                let mut command = CommandBuilder::new(path);
                command.arg("/D");
                command
            };
            let size = dimensions(cols, rows)?;
            let pair = native_pty_system()
                .openpty(size)
                .map_err(|e| e.to_string())?;
            let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
            let mut writer = pair.master.take_writer().map_err(|e| e.to_string())?;
            let mut command = command;
            command.cwd(strip_windows_verbatim_prefix(root));
            for (key, _) in std::env::vars_os() {
                if key
                    .to_string_lossy()
                    .to_ascii_uppercase()
                    .starts_with("HARNESS_STUDIO_")
                {
                    command.env_remove(key);
                }
            }
            let mut child = pair
                .slave
                .spawn_command(command)
                .map_err(|e| e.to_string())?;
            drop(pair.slave);
            let job = KillOnCloseJob::new()
                .and_then(|job| {
                    let handle = child.as_raw_handle().ok_or(std::io::ErrorKind::NotFound)?;
                    job.assign(handle)?;
                    Ok(job)
                })
                .map_err(|e| {
                    let _ = child.kill();
                    e.to_string()
                })?;

            let output = Arc::new(Mutex::new(Output::default()));
            let buffered = Arc::clone(&output);
            thread::spawn(move || {
                let mut buffer = [0u8; 8192];
                while let Ok(count @ 1..) = reader.read(&mut buffer) {
                    let Ok(mut state) = buffered.lock() else {
                        break;
                    };
                    if state.bytes.len() + count > OUTPUT_LIMIT {
                        state.bytes.clear();
                        state.truncated = true;
                    }
                    state.bytes.extend_from_slice(&buffer[..count]);
                }
                if let Ok(mut state) = buffered.lock() {
                    state.ended = true;
                }
            });
            let (input, queued) = mpsc::sync_channel::<Vec<u8>>(16);
            thread::spawn(move || {
                for bytes in queued {
                    if writer.write_all(&bytes).is_err() || writer.flush().is_err() {
                        break;
                    }
                }
            });
            Ok(Self {
                _job: job,
                input,
                master: pair.master,
                output,
                child: Mutex::new(child),
            })
        }

        pub fn resize(&self, cols: u16, rows: u16) -> Result<(), String> {
            self.master
                .resize(dimensions(cols, rows)?)
                .map_err(|e| e.to_string())
        }

        pub fn write(&self, bytes: Vec<u8>) -> Result<(), String> {
            if bytes.len() > 65536 {
                return Err("Terminal input exceeds 64 KiB".into());
            }
            self.input.try_send(bytes).map_err(|e| e.to_string())
        }

        pub fn read(&self) -> Result<Output, String> {
            let mut state = self.output.lock().map_err(|e| e.to_string())?;
            Ok(Output {
                bytes: std::mem::take(&mut state.bytes),
                truncated: std::mem::take(&mut state.truncated),
                ended: state.ended,
            })
        }

        pub fn interaction(&self) -> super::Interaction {
            let status = self
                .child
                .lock()
                .ok()
                .and_then(|mut child| child.try_wait().ok());
            match status {
                Some(None) => super::Interaction::Running,
                Some(Some(status)) if status.success() => super::Interaction::Exited,
                _ => super::Interaction::Failed,
            }
        }
    }

    fn dimensions(cols: u16, rows: u16) -> Result<PtySize, String> {
        if !(1..=500).contains(&cols) || !(1..=300).contains(&rows) {
            return Err("Invalid terminal dimensions".into());
        }
        Ok(PtySize {
            cols,
            rows,
            pixel_width: 0,
            pixel_height: 0,
        })
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use std::time::{Duration, Instant};
        use windows_sys::Win32::Foundation::{CloseHandle, WAIT_OBJECT_0};
        use windows_sys::Win32::System::Threading::{
            OpenProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION,
            SYNCHRONIZATION_SYNCHRONIZE,
        };

        #[test]
        fn direct_terminal_launch_reports_nonzero_exit() {
            let root = tempfile::tempdir().unwrap();
            let executable = PathBuf::from(std::env::var_os("SystemRoot").unwrap())
                .join("System32")
                .join("cmd.exe");
            let terminal = Session::start(
                root.path(),
                90,
                24,
                Some(crate::terminal::Launch {
                    id: "fixture".into(),
                    executable,
                    args: ["/D", "/C", "exit 17"].map(String::from).into(),
                    env: std::env::vars().collect(),
                }),
            )
            .expect("open a direct test process");
            let start = Instant::now();
            loop {
                let output = terminal.read().unwrap();
                if output.bytes.windows(4).any(|bytes| bytes == b"\x1b[6n") {
                    terminal.write(b"\x1b[1;1R".to_vec()).unwrap();
                }
                if matches!(terminal.interaction(), crate::terminal::Interaction::Failed) {
                    break;
                }
                assert!(start.elapsed() < Duration::from_secs(8));
                thread::sleep(Duration::from_millis(25));
            }
        }

        #[test]
        fn terminal_io_and_child_tree_follow_the_session_lifetime() {
            let root = tempfile::tempdir().unwrap();
            let terminal = Session::start(root.path(), 90, 24, None).expect("open ConPTY");
            terminal.resize(100, 28).unwrap();
            let start = Instant::now();
            let mut output = Vec::new();
            let mut prompted = false;
            let pid = loop {
                output.extend(terminal.read().unwrap().bytes);
                let text = String::from_utf8_lossy(&output);
                if !prompted && text.contains("\x1b[6n") {
                    // ConPTY asks the terminal emulator for the initial cursor position.
                    terminal.write(b"\x1b[1;1R".to_vec()).unwrap();
                    terminal.write(b"node -e \"console.log('HS_CHILD=' + process.pid + ';'); setInterval(()=>{},1000)\"\r".to_vec()).unwrap();
                    prompted = true;
                }
                if let Some(value) = text.match_indices("HS_CHILD=").find_map(|(index, _)| {
                    text[index + 9..]
                        .split_once(';')
                        .and_then(|(pid, _)| pid.parse::<u32>().ok())
                }) {
                    break value;
                }
                assert!(start.elapsed() < Duration::from_secs(8), "{text}");
                thread::sleep(Duration::from_millis(25));
            };
            // SAFETY: the PID comes from the child; the handle is retained until after the wait.
            unsafe {
                let process = OpenProcess(
                    PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZATION_SYNCHRONIZE,
                    0,
                    pid,
                );
                assert!(!process.is_null(), "terminal child did not start");
                drop(terminal);
                let ended = WaitForSingleObject(process, 5000);
                CloseHandle(process);
                assert_eq!(
                    ended, WAIT_OBJECT_0,
                    "terminal child survived its Job Object"
                );
            }
        }
    }
}

#[cfg(windows)]
pub use windows::Output;

#[cfg(windows)]
impl TerminalState {
    pub fn start(
        &self,
        root: &std::path::Path,
        cols: u16,
        rows: u16,
        launch: Option<Launch>,
    ) -> Result<String, String> {
        let mut slot = self.session.lock().map_err(|e| e.to_string())?;
        if slot.is_some() {
            return Err("A terminal is already open".into());
        }
        let token = getrandom::u64().map_err(|e| e.to_string())?.to_string();
        *slot = Some((
            token.clone(),
            windows::Session::start(root, cols, rows, launch)?,
        ));
        Ok(token)
    }

    pub fn interaction_state(&self, token: &str) -> Option<Interaction> {
        let slot = self.session.lock().ok()?;
        let (_, session) = slot.as_ref().filter(|(id, _)| id == token)?;
        Some(session.interaction())
    }

    pub fn control(&self, token: &str, action: Action) -> Result<Option<Output>, String> {
        let mut slot = self.session.lock().map_err(|e| e.to_string())?;
        let Some((_, session)) = slot.as_ref().filter(|(id, _)| id == token) else {
            return Err("The terminal session is closed".into());
        };
        match action {
            Action::Read => return session.read().map(Some),
            Action::Resize { cols, rows } => session.resize(cols, rows)?,
            Action::Write { bytes } => session.write(bytes)?,
            Action::Close => {
                let previous = slot.take();
                drop(slot);
                drop(previous);
            }
        }
        Ok(None)
    }
}

#[derive(serde::Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum Action {
    Read,
    Resize { cols: u16, rows: u16 },
    Write { bytes: Vec<u8> },
    Close,
}

#[cfg(not(windows))]
pub type Output = ();
