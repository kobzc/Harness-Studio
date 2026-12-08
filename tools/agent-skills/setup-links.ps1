<#
.SYNOPSIS
  Recreates the local directory junctions that let every agent harness see the
  same project skills (Windows junctions are not portable through Git).

.DESCRIPTION
  Canonical skill trees versioned in Git:
    .agents/skills/<skill>          (claudekit design skills, frontend-design, ui-ux-pro-max)
    .agent/skills/impeccable        (the Impeccable launcher expects this path)
  Junctions created (ignored by Git):
    .claude/skills                  -> .agents/skills
    .codex/skills                   -> .agents/skills
    .agents/skills/impeccable       -> .agent/skills/impeccable
    .agent/skills/frontend-design   -> .agents/skills/frontend-design
    .agent/skills/ui-ux-pro-max     -> .agents/skills/ui-ux-pro-max

  Archify (archify, archify-pr) is NOT versioned: it is pinned in skills-lock.json
  (github tt-a1i/archify, commit 686cfe3) and must be reinstalled into
  .agents/skills/ by the skills installer. This script does not download anything.

  Idempotent: existing correct junctions are kept; a real directory in a junction
  slot is reported and left untouched.

.EXAMPLE
  pwsh -File tools/agent-skills/setup-links.ps1
#>
[CmdletBinding()]
param(
  [string]$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
)

$ErrorActionPreference = 'Stop'

$links = @(
  @{ Link = '.claude/skills';                Target = '.agents/skills' },
  @{ Link = '.codex/skills';                 Target = '.agents/skills' },
  @{ Link = '.agents/skills/impeccable';     Target = '.agent/skills/impeccable' },
  @{ Link = '.agent/skills/frontend-design'; Target = '.agents/skills/frontend-design' },
  @{ Link = '.agent/skills/ui-ux-pro-max';   Target = '.agents/skills/ui-ux-pro-max' }
)

foreach ($entry in $links) {
  $link = Join-Path $RepoRoot $entry.Link
  $target = Join-Path $RepoRoot $entry.Target

  if (-not (Test-Path -LiteralPath $target)) {
    Write-Warning "Target missing, skipped: $($entry.Target)"
    continue
  }

  $parent = Split-Path -Parent $link
  if (-not (Test-Path -LiteralPath $parent)) {
    New-Item -ItemType Directory -Path $parent | Out-Null
  }

  if (Test-Path -LiteralPath $link) {
    $item = Get-Item -LiteralPath $link -Force
    if ($item.LinkType -eq 'Junction' -and ((Resolve-Path $item.Target).Path -eq (Resolve-Path $target).Path)) {
      Write-Host "ok      $($entry.Link)"
    } else {
      Write-Warning "exists, left untouched (not the expected junction): $($entry.Link)"
    }
    continue
  }

  New-Item -ItemType Junction -Path $link -Target $target | Out-Null
  Write-Host "created $($entry.Link) -> $($entry.Target)"
}

if (-not (Test-Path -LiteralPath (Join-Path $RepoRoot '.agents/skills/archify/SKILL.md'))) {
  Write-Host 'note    Archify not installed: reinstall archify + archify-pr from tt-a1i/archify @ 686cfe3 (see skills-lock.json).'
}
