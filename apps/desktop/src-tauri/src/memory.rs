use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::mem::{size_of, zeroed};
use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use windows_sys::Win32::System::ProcessStatus::{
    K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX,
};
use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

fn processes() -> HashMap<u32, (u32, String)> {
    let mut entries = HashMap::new();
    // SAFETY: the snapshot and initialized Win32 entry live until the iteration ends.
    unsafe {
        let handle = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if handle == INVALID_HANDLE_VALUE {
            return entries;
        }
        let mut value: PROCESSENTRY32W = zeroed();
        value.dwSize = size_of::<PROCESSENTRY32W>() as u32;
        let mut found = Process32FirstW(handle, &mut value);
        while found != 0 {
            let end = value
                .szExeFile
                .iter()
                .position(|ch| *ch == 0)
                .unwrap_or(value.szExeFile.len());
            entries.insert(
                value.th32ProcessID,
                (
                    value.th32ParentProcessID,
                    String::from_utf16_lossy(&value.szExeFile[..end]).to_ascii_lowercase(),
                ),
            );
            found = Process32NextW(handle, &mut value);
        }
        CloseHandle(handle);
    }
    entries
}

fn counters(pid: u32) -> Option<(u64, u64)> {
    // SAFETY: the process handle is used only for read-only accounting. The extended
    // counter struct starts with the base layout required by GetProcessMemoryInfo.
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() {
            return None;
        }
        let mut memory: PROCESS_MEMORY_COUNTERS_EX = zeroed();
        memory.cb = size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32;
        let ok = K32GetProcessMemoryInfo(
            process,
            (&mut memory as *mut PROCESS_MEMORY_COUNTERS_EX).cast::<PROCESS_MEMORY_COUNTERS>(),
            memory.cb,
        );
        CloseHandle(process);
        (ok != 0).then_some((memory.WorkingSetSize as u64, memory.PrivateUsage as u64))
    }
}

pub fn measure(core_pid: Option<u32>) -> Value {
    let desktop_pid = std::process::id();
    let entries = processes();
    let owned_core = core_pid.filter(|id| {
        entries
            .get(id)
            .is_some_and(|(parent, _)| *parent == desktop_pid)
    });
    let mut child_ids = HashSet::new();
    let mut parents = owned_core.into_iter().collect::<Vec<_>>();
    parents.extend(entries.iter().filter_map(|(id, (parent, name))| {
        (*parent == desktop_pid && name == "msedgewebview2.exe").then_some(*id)
    }));
    for id in &parents {
        if Some(*id) != owned_core {
            child_ids.insert(*id);
        }
    }
    while let Some(parent) = parents.pop() {
        for (id, (ppid, name)) in &entries {
            if *ppid == parent
                && !matches!(
                    name.as_str(),
                    "chrome.exe" | "msedge.exe" | "brave.exe" | "firefox.exe" | "vivaldi.exe"
                )
                && Some(*id) != owned_core
                && *id != desktop_pid
                && child_ids.insert(*id)
            {
                parents.push(*id);
            }
        }
    }
    let mut rss = 0;
    let mut private = 0;
    let mut measured = 0;
    for pid in &child_ids {
        if let Some((working_set, commit)) = counters(*pid) {
            rss += working_set;
            private += commit;
            measured += 1;
        }
    }
    let desktop = counters(desktop_pid);
    json!({
        "desktopRssBytes": desktop.map(|c| c.0),
        "desktopPrivateBytes": desktop.map(|c| c.1),
        "managedChildrenRssBytes": (measured > 0 || owned_core.is_some()).then_some(rss),
        "managedChildrenPrivateBytes": (measured > 0 || owned_core.is_some()).then_some(private),
        "memoryMethod": "win32_working_set_and_private_commit",
        "measuredChildren": measured,
        "unmeasuredChildren": child_ids.len() - measured,
        "unmeasuredExternalNote": "external_browsers_and_inaccessible_processes_excluded"
    })
}
