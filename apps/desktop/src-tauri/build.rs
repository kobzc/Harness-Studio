fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "core_call",
            "core_status",
            "core_restart",
            "project_pick_and_register",
            "fs_list_files",
            "fs_search_files",
            "fs_read_file",
            "preview_open",
            "terminal_open",
            "terminal_control",
            "fs_write_file",
            "fs_watch_project",
            "open_project_file",
        ]),
    ))
    .expect("build desktop command permissions");
}
