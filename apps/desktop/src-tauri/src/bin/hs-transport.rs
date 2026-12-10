#[cfg(windows)]
fn main() {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.len() != 2 {
        std::process::exit(2);
    }
    let Some(pipe) = args[0].to_str() else {
        std::process::exit(2);
    };
    if let Err(err) = harness_studio_lib::run_cli_transport(pipe, std::path::Path::new(&args[1])) {
        eprintln!("Harness Studio IPC authentication failed: {}", err.kind());
        std::process::exit(1);
    }
}

#[cfg(not(windows))]
fn main() {
    std::process::exit(2);
}
