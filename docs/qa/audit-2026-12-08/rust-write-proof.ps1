[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [string]$RepositoryRoot
)

# Independent audit only. The original Rust modules are included from their current paths.
# All generated source, lockfile changes and Cargo build output stay in one temporary folder.
# No project files, original target directory, app data, or provider CLIs are modified.
$ErrorActionPreference = 'Stop'
$AuditCargoExit = 1
$AuditRoot = $null
$AuditUtf8 = New-Object System.Text.UTF8Encoding($false)

function Get-AuditBlock {
    param([string]$Source, [string]$Pattern, [string]$Label)
    $AuditMatch = [regex]::Match($Source, $Pattern)
    if (-not $AuditMatch.Success) {
        throw "Could not extract original block: $Label"
    }
    return $AuditMatch.Value
}

function Get-AuditLockedVersion {
    param([string]$LockSource, [string]$PackageName, [string]$RequiredSeries)
    $AuditPattern = '(?ms)^\[\[package\]\]\r?\nname = "' + [regex]::Escape($PackageName) + '"\r?\nversion = "([^"]+)"'
    $AuditVersionMatches = [regex]::Matches($LockSource, $AuditPattern)
    $AuditVersions = @($AuditVersionMatches | ForEach-Object { $_.Groups[1].Value } | Where-Object { $_.StartsWith($RequiredSeries + '.') })
    if ($AuditVersions.Count -ne 1) {
        throw "Expected one locked version for $PackageName in series $RequiredSeries; got $($AuditVersions.Count)"
    }
    return $AuditVersions[0]
}

try {
    $RepositoryRoot = [IO.Path]::GetFullPath($RepositoryRoot)
    $AuditFsDir = Join-Path $RepositoryRoot 'apps\desktop\src-tauri\src\fs'
    $AuditOriginalLock = Join-Path $RepositoryRoot 'apps\desktop\src-tauri\Cargo.lock'
    $AuditModSource = [IO.File]::ReadAllText((Join-Path $AuditFsDir 'mod.rs'))
    $AuditLockSource = [IO.File]::ReadAllText($AuditOriginalLock)
    $AuditReadPath = Join-Path $AuditFsDir 'read.rs'
    $AuditWritePath = Join-Path $AuditFsDir 'write.rs'
    if (-not (Test-Path -LiteralPath $AuditReadPath -PathType Leaf)) { throw 'Original read.rs missing' }
    if (-not (Test-Path -LiteralPath $AuditWritePath -PathType Leaf)) { throw 'Original write.rs missing' }

    # Extract the original declarations exactly, including their derive/serde attributes.
    $AuditReadType = Get-AuditBlock $AuditModSource '(?ms)^#\[derive\(Debug, Clone, PartialEq, Eq, Serialize, Deserialize\)\]\r?\n#\[serde\(rename_all = "camelCase"\)\]\r?\npub struct ReadFileResult \{.*?^\}' 'ReadFileResult'
    $AuditWriteType = Get-AuditBlock $AuditModSource '(?ms)^#\[derive\(Debug, Clone, PartialEq, Eq, Serialize, Deserialize\)\]\r?\n#\[serde\(rename_all = "camelCase"\)\]\r?\npub struct WriteFileResult \{.*?^\}' 'WriteFileResult'
    $AuditErrorType = Get-AuditBlock $AuditModSource '(?ms)^#\[derive\(Debug, Error\)\]\r?\npub enum FsError \{.*?^\}' 'FsError'
    $AuditPathHelper = Get-AuditBlock $AuditModSource '(?ms)^pub\(crate\) fn path_to_forward_slash\(path: &Path\) -> String \{.*?^\}' 'path_to_forward_slash'

    # These are the direct dependency series from the audited Cargo.toml. There can also be
    # sha2 0.10 / thiserror 1 in Tauri's transitive graph; do not accidentally select those.
    $AuditShaVersion = Get-AuditLockedVersion $AuditLockSource 'sha2' '0.11'
    $AuditSerdeVersion = Get-AuditLockedVersion $AuditLockSource 'serde' '1'
    $AuditErrorVersion = Get-AuditLockedVersion $AuditLockSource 'thiserror' '2'
    $AuditTempVersion = Get-AuditLockedVersion $AuditLockSource 'tempfile' '3'

    $AuditRoot = Join-Path ([IO.Path]::GetTempPath()) ('hs-independent-rust-race-' + [guid]::NewGuid().ToString('N'))
    [IO.Directory]::CreateDirectory((Join-Path $AuditRoot 'src')) | Out-Null
    $AuditManifest = @"
[package]
name = "hs-independent-fs-audit"
version = "0.0.0"
edition = "2021"

[dependencies]
sha2 = "=$AuditShaVersion"
serde = { version = "=$AuditSerdeVersion", features = ["derive"] }
thiserror = "=$AuditErrorVersion"

[dev-dependencies]
tempfile = "=$AuditTempVersion"
"@

    $AuditLib = @"
#![allow(dead_code)]

pub mod fs {
    use serde::{Deserialize, Serialize};
    use std::path::Path;
    use thiserror::Error;

$AuditReadType

$AuditWriteType

$AuditErrorType

$AuditPathHelper

    pub mod read {
        include!(r#"$AuditReadPath"#);
    }
    pub use read::{read_scoped_file, sha256_hex, MAX_READ_BYTES_CEILING};

    pub mod write {
        include!(r#"$AuditWritePath"#);

        #[cfg(test)]
        mod independent_audit {
            use super::*;
            use std::fs;
            use tempfile::TempDir;

            #[test]
            fn audit_external_update_after_validation_is_not_lost() {
                let dir = TempDir::new().unwrap();
                let target = dir.path().join("race.md");
                fs::write(&target, "original").unwrap();
                let external_target = target.clone();
                after_temp_file_for_this_thread(move || {
                    fs::write(&external_target, "external update after validation")
                });

                let result = write_scoped_file(
                    dir.path(),
                    "race.md",
                    "editor update",
                    Some(&sha256_hex(b"original")),
                );
                let disk = fs::read_to_string(&target).unwrap();
                println!("AUDIT result={result:?}");
                println!("AUDIT expected_external_text={:?}", "external update after validation");
                println!("AUDIT actual_disk_text={disk:?}");
                println!("AUDIT save_returned_ok={}", result.is_ok());
                println!("AUDIT external_write_preserved={}", disk == "external update after validation");
                println!("AUDIT editor_replaced_external_write={}", disk == "editor update");

                assert!(matches!(result, Err(FsError::Conflict(_))), "got {result:?}");
                assert_eq!(disk, "external update after validation");
            }
        }
    }
}
"@

    [IO.File]::WriteAllText((Join-Path $AuditRoot 'Cargo.toml'), $AuditManifest, $AuditUtf8)
    [IO.File]::WriteAllText((Join-Path $AuditRoot 'src\lib.rs'), $AuditLib, $AuditUtf8)
    # Preserve selected transitive versions where Cargo can reuse the original lock entries.
    Copy-Item -LiteralPath $AuditOriginalLock -Destination (Join-Path $AuditRoot 'Cargo.lock')

    Write-Output ('AUDIT source_write_sha256=' + (Get-FileHash -LiteralPath $AuditWritePath -Algorithm SHA256).Hash)
    Write-Output ('AUDIT dependency_versions=sha2:' + $AuditShaVersion + ',serde:' + $AuditSerdeVersion + ',thiserror:' + $AuditErrorVersion + ',tempfile:' + $AuditTempVersion)

    # A failed regression is the expected signal; capture its native exit code explicitly.
    # The setting is local to this script invocation, never a global/profile change.
    $PSNativeCommandUseErrorActionPreference = $false
    $ErrorActionPreference = 'Continue'
    & cargo test --offline --manifest-path (Join-Path $AuditRoot 'Cargo.toml') --target-dir (Join-Path $AuditRoot 'target') --lib audit_external_update_after_validation_is_not_lost -- --nocapture
    $AuditCargoExit = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    Write-Output ('AUDIT_CARGO_EXIT=' + $AuditCargoExit)
}
finally {
    if ($null -ne $AuditRoot -and (Test-Path -LiteralPath $AuditRoot)) {
        Remove-Item -LiteralPath $AuditRoot -Recurse -Force
    }
}

# A regression failure is intentionally nonzero. Root records it as an audit reproduction,
# not as a failure of the existing unmodified suite. Offline dependency errors are distinct.
exit $AuditCargoExit
