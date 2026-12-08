//! Ties the core's lifetime to the app process (QA-A).
//!
//! On Windows the spawned core is assigned to a Job Object created with
//! `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`. The app owns the only handle to that job for its whole
//! lifetime and never closes it early, so when the app process dies for any reason (crash, Task
//! Manager, `Stop-Process -Force`, logoff) the OS closes the handle and kills the core with
//! everything it spawned. Without this an orphaned core kept `\\.\pipe\<pipe>` and the next
//! launch failed with `EADDRINUSE`. The core's parent-PID watchdog
//! (`HARNESS_STUDIO_PARENT_PID`) is the cross-platform backup.

#[cfg(windows)]
mod imp {
    use std::os::windows::io::RawHandle;
    use std::sync::OnceLock;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, IsProcessInJob,
        JobObjectExtendedLimitInformation, SetInformationJobObject,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    /// An owned Job Object handle whose processes are killed when it is closed.
    pub struct KillOnCloseJob(HANDLE);

    // The handle is only passed to thread-safe kernel calls.
    unsafe impl Send for KillOnCloseJob {}
    unsafe impl Sync for KillOnCloseJob {}

    impl KillOnCloseJob {
        pub fn new() -> std::io::Result<Self> {
            // SAFETY: plain Win32 calls; the handle is checked and owned by the returned value.
            unsafe {
                let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if handle.is_null() {
                    return Err(std::io::Error::last_os_error());
                }
                let job = Self(handle);
                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let ok = SetInformationJobObject(
                    job.0,
                    JobObjectExtendedLimitInformation,
                    std::ptr::addr_of!(info).cast(),
                    std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                );
                if ok == 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(job)
            }
        }

        /// Assigns a live process (by its handle) to the job.
        pub fn assign(&self, process: RawHandle) -> std::io::Result<()> {
            // SAFETY: `process` is a valid process handle borrowed from a live child.
            let ok = unsafe { AssignProcessToJobObject(self.0, process as HANDLE) };
            if ok == 0 {
                Err(std::io::Error::last_os_error())
            } else {
                Ok(())
            }
        }

        /// Whether the process belongs to this job.
        pub fn contains(&self, process: RawHandle) -> bool {
            let mut result = 0;
            // SAFETY: valid handles; `result` is a valid out pointer.
            let ok = unsafe { IsProcessInJob(process as HANDLE, self.0, &mut result) };
            ok != 0 && result != 0
        }
    }

    impl Drop for KillOnCloseJob {
        fn drop(&mut self) {
            // SAFETY: the handle is owned and closed exactly once.
            unsafe {
                CloseHandle(self.0);
            }
        }
    }

    /// The app-lifetime job. Stored in a static that is never dropped: the handle is closed only
    /// by the OS when the app process ends, which is what kills the core.
    fn app_job() -> Result<&'static KillOnCloseJob, String> {
        static JOB: OnceLock<Result<KillOnCloseJob, String>> = OnceLock::new();
        JOB.get_or_init(|| KillOnCloseJob::new().map_err(|err| err.to_string()))
            .as_ref()
            .map_err(Clone::clone)
    }

    /// Puts a spawned core into the app-lifetime kill-on-close job.
    pub fn bind_to_app_lifetime(child: &tokio::process::Child) -> Result<(), String> {
        let job = app_job()?;
        let handle = child
            .raw_handle()
            .ok_or_else(|| "child has no process handle".to_string())?;
        job.assign(handle).map_err(|err| err.to_string())
    }
}

#[cfg(windows)]
pub use imp::{bind_to_app_lifetime, KillOnCloseJob};

/// Non-Windows: nothing to do here; the core's parent-PID watchdog covers an app that died.
#[cfg(not(windows))]
pub fn bind_to_app_lifetime(_child: &tokio::process::Child) -> Result<(), String> {
    Ok(())
}

#[cfg(all(test, windows))]
mod tests {
    use super::KillOnCloseJob;
    use std::os::windows::io::AsRawHandle;
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    #[test]
    fn closing_the_job_kills_its_processes() {
        let job = KillOnCloseJob::new().expect("create job");
        let mut child = Command::new("node")
            .args(["-e", "setInterval(() => {}, 1000)"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn node");
        job.assign(child.as_raw_handle()).expect("assign to job");
        assert!(job.contains(child.as_raw_handle()));
        assert!(
            child.try_wait().expect("try_wait").is_none(),
            "child alive while job open"
        );

        // What the OS does when the app process dies: the last job handle is closed.
        drop(job);

        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            if child.try_wait().expect("try_wait").is_some() {
                break;
            }
            assert!(
                Instant::now() < deadline,
                "child still alive after the job was closed"
            );
            std::thread::sleep(Duration::from_millis(50));
        }
    }
}
