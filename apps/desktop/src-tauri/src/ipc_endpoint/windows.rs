use std::ffi::c_void;
use std::fs::{File, OpenOptions};
use std::io;
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle, RawHandle};
use std::ptr::{null, null_mut};
use windows_sys::Win32::Foundation::{LocalFree, GENERIC_READ, GENERIC_WRITE, HANDLE};
use windows_sys::Win32::Security::Authorization::{
    ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, GetSecurityInfo,
    SetSecurityInfo, SDDL_REVISION_1, SE_FILE_OBJECT, SE_KERNEL_OBJECT, SE_OBJECT_TYPE,
};
use windows_sys::Win32::Security::{
    GetAce, GetSecurityDescriptorControl, GetSecurityDescriptorDacl, GetTokenInformation,
    TokenUser, ACCESS_ALLOWED_ACE, ACE_HEADER, DACL_SECURITY_INFORMATION,
    OWNER_SECURITY_INFORMATION, PROTECTED_DACL_SECURITY_INFORMATION, PSID, SE_DACL_PROTECTED,
    TOKEN_QUERY, TOKEN_USER,
};
use windows_sys::Win32::Storage::FileSystem::{
    FILE_ALL_ACCESS, READ_CONTROL, SECURITY_IDENTIFICATION, WRITE_DAC,
};
use windows_sys::Win32::System::Pipes::GetNamedPipeServerProcessId;
use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

struct LocalMemory(*mut c_void);

impl Drop for LocalMemory {
    fn drop(&mut self) {
        unsafe { LocalFree(self.0) };
    }
}

fn check(success: i32) -> io::Result<()> {
    if success == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

fn check_status(status: u32) -> io::Result<()> {
    if status == 0 {
        Ok(())
    } else {
        Err(io::Error::from_raw_os_error(status as i32))
    }
}

fn denied(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::PermissionDenied, message)
}

fn sid_text(sid: PSID) -> io::Result<String> {
    let mut wide = null_mut();
    check(unsafe { ConvertSidToStringSidW(sid, &mut wide) })?;
    let _allocation = LocalMemory(wide.cast());
    let length = (0..)
        .find(|&offset| unsafe { *wide.add(offset) == 0 })
        .unwrap();
    Ok(String::from_utf16_lossy(unsafe {
        std::slice::from_raw_parts(wide, length)
    }))
}

fn own_sid() -> io::Result<String> {
    let mut token = null_mut();
    check(unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) })?;
    let token = unsafe { OwnedHandle::from_raw_handle(token) };
    let token = token.as_raw_handle();
    let mut bytes = 0;
    unsafe { GetTokenInformation(token, TokenUser, null_mut(), 0, &mut bytes) };
    if bytes == 0 {
        return Err(io::Error::last_os_error());
    }
    let mut storage = vec![0usize; (bytes as usize).div_ceil(size_of::<usize>())];
    check(unsafe {
        GetTokenInformation(
            token,
            TokenUser,
            storage.as_mut_ptr().cast(),
            bytes,
            &mut bytes,
        )
    })?;
    let user = unsafe { &*storage.as_ptr().cast::<TOKEN_USER>() };
    sid_text(user.User.Sid)
}

struct SecurityInfo {
    owner: String,
    protected: bool,
    entries: Vec<AccessEntry>,
}

#[derive(PartialEq, Eq)]
struct AccessEntry {
    sid: String,
    kind: u8,
    mask: u32,
    flags: u8,
}

fn expected_entries(kind: SE_OBJECT_TYPE, user: &str) -> Vec<AccessEntry> {
    let mut expected = Vec::with_capacity(3);
    let entry = |sid: &str, kind| AccessEntry {
        sid: sid.into(),
        kind,
        mask: FILE_ALL_ACCESS,
        flags: 0,
    };
    if kind == SE_KERNEL_OBJECT {
        expected.push(entry("S-1-5-2", 1)); // NETWORK deny precedes the two grants.
    }
    expected.extend([entry("S-1-5-18", 0), entry(user, 0)]);
    expected
}

fn read_acl(handle: HANDLE, kind: SE_OBJECT_TYPE) -> io::Result<SecurityInfo> {
    let mut owner = null_mut();
    let mut acl = null_mut();
    let mut descriptor = null_mut();
    check_status(unsafe {
        GetSecurityInfo(
            handle,
            kind,
            OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
            &mut owner,
            null_mut(),
            &mut acl,
            null_mut(),
            &mut descriptor,
        )
    })?;
    let descriptor = LocalMemory(descriptor);
    let owner = sid_text(owner)?;
    let mut control = 0;
    let mut revision = 0;
    check(unsafe { GetSecurityDescriptorControl(descriptor.0, &mut control, &mut revision) })?;
    if acl.is_null() {
        return Err(denied("IPC object has no restrictive ACL"));
    }
    let mut entries = Vec::new();
    for index in 0..unsafe { (*acl).AceCount } {
        let mut ace = null_mut();
        check(unsafe { GetAce(acl, index.into(), &mut ace) })?;
        let header = unsafe { &*ace.cast::<ACE_HEADER>() };
        if matches!(header.AceType, 0 | 1) {
            // ACCESS_ALLOWED_ACE and ACCESS_DENIED_ACE have the same layout.
            let entry = unsafe { &*ace.cast::<ACCESS_ALLOWED_ACE>() };
            entries.push(AccessEntry {
                sid: sid_text(std::ptr::addr_of!(entry.SidStart).cast_mut().cast())?,
                kind: header.AceType,
                mask: entry.Mask,
                flags: header.AceFlags,
            });
        } else {
            return Err(denied("Unsupported ACL entry on IPC object"));
        }
    }
    Ok(SecurityInfo {
        owner,
        protected: control & SE_DACL_PROTECTED != 0,
        entries,
    })
}

pub fn restrict_handle(file: &File, protect_from_inheritance: bool) -> io::Result<()> {
    let user = own_sid()?;
    let handle = file.as_raw_handle();
    let kind = if protect_from_inheritance {
        SE_FILE_OBJECT
    } else {
        SE_KERNEL_OBJECT
    };
    let before = read_acl(handle, kind)
        .map_err(|err| io::Error::other(format!("read original ACL: {err}")))?;
    if before.owner != user {
        return Err(denied("IPC object owner differs from the desktop account"));
    }
    let network = if kind == SE_KERNEL_OBJECT {
        "(D;;FA;;;NU)"
    } else {
        ""
    };
    let sddl: Vec<u16> = format!("D:P{network}(A;;FA;;;SY)(A;;FA;;;{user})")
        .encode_utf16()
        .chain([0])
        .collect();
    let mut descriptor = null_mut();
    check(unsafe {
        ConvertStringSecurityDescriptorToSecurityDescriptorW(
            sddl.as_ptr(),
            SDDL_REVISION_1,
            &mut descriptor,
            null_mut(),
        )
    })?;
    let descriptor = LocalMemory(descriptor);
    let mut acl = null_mut();
    let mut present = 0;
    let mut defaulted = 0;
    check(unsafe {
        GetSecurityDescriptorDacl(descriptor.0, &mut present, &mut acl, &mut defaulted)
    })?;
    if present == 0 || acl.is_null() {
        return Err(denied("Could not build IPC ACL"));
    }
    let protection_flag = if protect_from_inheritance {
        PROTECTED_DACL_SECURITY_INFORMATION
    } else {
        0
    };
    check_status(unsafe {
        SetSecurityInfo(
            handle,
            kind,
            DACL_SECURITY_INFORMATION | protection_flag,
            null_mut(),
            null_mut(),
            acl,
            null(),
        )
    })
    .map_err(|err| io::Error::other(format!("apply explicit ACL: {err}")))?;

    verify_acl(handle, kind, &user)
}

fn verify_acl(handle: RawHandle, kind: SE_OBJECT_TYPE, user: &str) -> io::Result<()> {
    let verified = read_acl(handle, kind)?;
    if verified.owner != user
        || (kind == SE_FILE_OBJECT && !verified.protected)
        || verified.entries != expected_entries(kind, user)
    {
        return Err(denied(
            "IPC ACL does not match the expected account and SYSTEM",
        ));
    }
    Ok(())
}

pub fn verify_pipe_acl(handle: RawHandle) -> io::Result<()> {
    verify_acl(handle, SE_KERNEL_OBJECT, &own_sid()?)
}

pub fn verify_pipe_pid(handle: RawHandle, expected: u32) -> io::Result<()> {
    let mut actual = 0;
    check(unsafe { GetNamedPipeServerProcessId(handle, &mut actual) })?;
    if actual != expected {
        return Err(denied("IPC peer PID differs from the supervised core"));
    }
    Ok(())
}

pub fn secure_pipe(pipe: &str, pid: u32) -> io::Result<()> {
    if !pipe.starts_with(r"\\.\pipe\") {
        return Err(denied("IPC endpoint must be a local named pipe"));
    }
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .access_mode(GENERIC_READ | GENERIC_WRITE | READ_CONTROL | WRITE_DAC)
        .security_qos_flags(SECURITY_IDENTIFICATION)
        .open(pipe)
        .map_err(|err| io::Error::other(format!("open named pipe for security changes: {err}")))?;
    verify_pipe_pid(file.as_raw_handle(), pid)
        .map_err(|err| io::Error::other(format!("identify named pipe: {err}")))?;
    restrict_handle(&file, false)
}

pub fn token_options(options: &mut OpenOptions) {
    options
        .access_mode(GENERIC_WRITE | READ_CONTROL | WRITE_DAC)
        .share_mode(0);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Stdio;
    use tokio::io::{AsyncBufReadExt, BufReader};
    use tokio::net::windows::named_pipe::ServerOptions;
    use tokio::process::Command;

    fn audit_entry(entry: &AccessEntry, user: &str) -> String {
        let principal = match entry.sid.as_str() {
            sid if sid == user => "current-user",
            "S-1-1-0" => "Everyone",
            "S-1-5-7" => "Anonymous",
            "S-1-5-18" => "SYSTEM",
            "S-1-5-2" => "NETWORK",
            "S-1-5-32-544" => "Administrators",
            _ => "other SID",
        };
        format!(
            "{principal}: type={} mask={:#x} flags={:#x}",
            entry.kind, entry.mask, entry.flags
        )
    }

    #[tokio::test]
    async fn audits_node_named_pipe_before_and_after_acl_on_multiple_connections() {
        let temp = tempfile::tempdir().unwrap();
        let token = temp.path().join("core.token");
        let original_token = temp.path().join("default.token");
        let pipe = format!(
            r"\\.\pipe\hs-node-acl-{}",
            super::super::random_hex::<12>().unwrap()
        );
        let mut node = Command::new("node").kill_on_drop(true).stdout(Stdio::piped())
            .arg("-e").arg("require('node:net').createServer(socket => socket.resume()).listen(process.argv[1], () => { require('node:fs').writeFileSync(process.argv[2], '', { mode: 0o600 }); process.stdout.write('ready\\n'); });")
            .arg(&pipe).arg(&original_token).spawn().unwrap();
        let mut stdout = BufReader::new(node.stdout.take().unwrap()).lines();
        assert_eq!(
            tokio::time::timeout(std::time::Duration::from_secs(5), stdout.next_line())
                .await
                .unwrap()
                .unwrap()
                .as_deref(),
            Some("ready")
        );
        let pid = node.id().unwrap();
        let user = own_sid().unwrap();
        {
            let pipe_client = File::open(&pipe).unwrap();
            verify_pipe_pid(pipe_client.as_raw_handle(), pid).unwrap();
            let baseline = read_acl(pipe_client.as_raw_handle(), SE_KERNEL_OBJECT).unwrap();
            assert_eq!(baseline.owner, user);
            eprintln!(
                "Node pipe default DACL (owner=current-user): {:?}",
                baseline
                    .entries
                    .iter()
                    .map(|entry| audit_entry(entry, &user))
                    .collect::<Vec<_>>()
            );
            let default_token = File::open(original_token).unwrap();
            let baseline = read_acl(default_token.as_raw_handle(), SE_FILE_OBJECT).unwrap();
            assert_eq!(baseline.owner, user);
            eprintln!(
                "Token created by Node (mode=0600; protected={}): {:?}",
                baseline.protected,
                baseline
                    .entries
                    .iter()
                    .map(|entry| audit_entry(entry, &user))
                    .collect::<Vec<_>>()
            );
        }
        let staged = super::super::secure_and_stage(&pipe, &token, pid, "fixture", "node").unwrap();
        let staged_file = File::open(&staged.path).unwrap();
        verify_acl(staged_file.as_raw_handle(), SE_FILE_OBJECT, &user).unwrap();
        for _ in 0..4 {
            let stream = tokio::net::windows::named_pipe::ClientOptions::new()
                .open(&pipe)
                .unwrap();
            verify_pipe_pid(stream.as_raw_handle(), pid).unwrap();
            verify_pipe_acl(stream.as_raw_handle()).unwrap();
            tokio::task::yield_now().await;
        }
        node.kill().await.unwrap();
    }

    #[tokio::test]
    async fn named_pipe_owner_and_published_token_have_explicit_acl() {
        let temp = tempfile::tempdir().unwrap();
        let token = temp.path().join("core.token");
        let pipe = format!(
            r"\\.\pipe\hs-acl-test-{}",
            super::super::random_hex::<12>().unwrap()
        );
        let _server = ServerOptions::new()
            .first_pipe_instance(true)
            .create(&pipe)
            .unwrap();
        let staged =
            super::super::secure_and_stage(&pipe, &token, std::process::id(), "fixture", "fixture")
                .expect("restrict and stage fixture endpoint");
        assert!(!token.exists());
        std::fs::rename(&staged.path, &token).unwrap();
        assert_eq!(std::fs::read_to_string(&token).unwrap(), "fixture\n");
        let file = File::open(&token).unwrap();
        let acl = read_acl(file.as_raw_handle(), SE_FILE_OBJECT).unwrap();
        let user = own_sid().unwrap();
        assert_eq!(acl.owner, user);
        assert!(acl.protected);
        assert!(acl.entries == expected_entries(SE_FILE_OBJECT, &user));
    }

    #[tokio::test]
    async fn unexpected_pid_and_abandoned_stage_cannot_publish() {
        let temp = tempfile::tempdir().unwrap();
        let token = temp.path().join("core.token");
        let pipe = format!(
            r"\\.\pipe\hs-acl-test-{}",
            super::super::random_hex::<12>().unwrap()
        );
        let server = ServerOptions::new()
            .first_pipe_instance(true)
            .create(&pipe)
            .unwrap();
        assert!(super::super::secure_and_stage(&pipe, &token, 0, "fixture", "wrong-pid").is_err());
        assert!(!token.exists());
        drop(server);
        let _server = ServerOptions::new()
            .first_pipe_instance(true)
            .create(&pipe)
            .unwrap();
        let staged = super::super::secure_and_stage(
            &pipe,
            &token,
            std::process::id(),
            "fixture",
            "abandoned",
        )
        .unwrap();
        drop(staged);
        assert_eq!(std::fs::read_dir(temp.path()).unwrap().count(), 0);
    }
}
