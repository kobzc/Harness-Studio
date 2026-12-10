use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

#[cfg(windows)]
mod windows;

#[cfg(windows)]
pub use windows::bridge;
#[cfg(windows)]
pub use windows::{verify_pipe_acl, verify_pipe_pid};

pub struct Bootstrap {
    pub tool_token: String,
    pub desktop_token: String,
    pub staging_id: String,
}

fn random_hex<const N: usize>() -> io::Result<String> {
    let mut bytes = [0u8; N];
    getrandom::fill(&mut bytes).map_err(|error| io::Error::other(error.to_string()))?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

impl Bootstrap {
    pub fn new() -> io::Result<Self> {
        Ok(Self {
            tool_token: random_hex::<32>()?,
            desktop_token: random_hex::<32>()?,
            staging_id: random_hex::<12>()?,
        })
    }

    pub fn input(&self) -> String {
        format!(
            "{} {} {}\n",
            self.tool_token, self.desktop_token, self.staging_id
        )
    }
}

#[cfg(unix)]
fn secure_pipe(pipe: &str, pid: u32) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let connection = std::os::unix::net::UnixStream::connect(pipe)?;
    let connection = tokio::net::UnixStream::from_std({
        connection.set_nonblocking(true)?;
        connection
    })?;
    if connection.peer_cred()?.pid() != Some(pid as i32) {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "IPC peer PID differs from the supervised core",
        ));
    }
    fs::set_permissions(pipe, fs::Permissions::from_mode(0o600))
}

#[cfg(windows)]
use windows::secure_pipe;

#[must_use]
pub struct StagedToken {
    path: PathBuf,
    #[cfg(windows)]
    endpoint: Option<PathBuf>,
}

impl Drop for StagedToken {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
        #[cfg(windows)]
        if let Some(endpoint) = &self.endpoint {
            let _ = fs::remove_file(endpoint);
        }
    }
}

pub fn secure_and_stage(
    pipe: &str,
    path: &Path,
    pid: u32,
    token: &str,
    staging_id: &str,
) -> io::Result<StagedToken> {
    secure_pipe(pipe, pid)
        .map_err(|error| io::Error::new(error.kind(), format!("Secure the pipe: {error}")))?;
    let mut staging = path.as_os_str().to_owned();
    staging.push(format!(".{staging_id}.pending"));
    let staging = PathBuf::from(staging);
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    #[cfg(windows)]
    windows::token_options(&mut options);

    let mut file = options.open(&staging)?;
    let staged = StagedToken {
        path: staging,
        #[cfg(windows)]
        endpoint: None,
    };
    let result = (|| {
        #[cfg(windows)]
        windows::restrict_handle(&file, true)
            .map_err(|error| io::Error::new(error.kind(), format!("Secure the token: {error}")))?;
        // The file is empty until access is restricted. The lock owner commits its rename.
        writeln!(file, "{token}")?;
        file.sync_all()
    })();
    drop(file);
    result.map(|()| staged)
}

/// The normal Windows supervisor stages both artifacts under the publication lease.
pub fn stage_supervised_endpoint(
    pipe: &str,
    path: &Path,
    pid: u32,
    token: &str,
    generation: &str,
) -> io::Result<StagedToken> {
    let staged = secure_and_stage(pipe, path, pid, token, generation)?;
    #[cfg(windows)]
    {
        let mut staged = staged;
        let suffix = format!(".endpoint.{generation}.pending");
        let mut endpoint = path.as_os_str().to_owned();
        endpoint.push(suffix);
        let endpoint = PathBuf::from(endpoint);
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        windows::token_options(&mut options);
        let mut file = options.open(&endpoint)?;
        staged.endpoint = Some(endpoint);
        windows::restrict_handle(&file, true)?;
        let value = windows::EndpointRecord::new(pipe, pid, token, generation)?;
        serde_json::to_writer(&mut file, &value)?;
        file.sync_all()?;
        Ok(staged)
    }
    #[cfg(not(windows))]
    Ok(staged)
}
