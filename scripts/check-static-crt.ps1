# Fails when a shipped Windows executable imports the Visual C++ runtime DLLs (VCRUNTIME140*.dll,
# MSVCP140*.dll, ...), which a PC without the VC++ Redistributable lacks. The static CRT comes
# from .cargo/config.toml (+crt-static); this catches a lost flag (e.g. RUSTFLAGS set in the env).
#
#   pwsh scripts/check-static-crt.ps1 <exe> [<exe> ...]
param([Parameter(Mandatory = $true, ValueFromRemainingArguments = $true)][string[]]$Paths)

$ErrorActionPreference = "Stop"
$vswhere = Join-Path ${env:ProgramFiles(x86)} "Microsoft Visual Studio\Installer\vswhere.exe"
$dumpbin = & $vswhere -latest -products * -find "VC\Tools\MSVC\*\bin\Hostx64\x64\dumpbin.exe" |
  Select-Object -First 1
if (-not $dumpbin) { Write-Error "dumpbin.exe not found"; exit 1 }

$failed = $false
foreach ($path in $Paths) {
  if (-not (Test-Path $path)) { Write-Error "missing: $path"; exit 1 }
  $output = & $dumpbin /nologo /dependents $path
  if ($LASTEXITCODE -ne 0) { Write-Error "dumpbin failed on $path"; exit 1 }
  $dlls = $output | ForEach-Object { $_.Trim() } | Where-Object { $_ -match '\.dll$' }
  Write-Host "$path imports: $($dlls -join ', ')"
  $runtime = $dlls | Where-Object { $_ -match '^(vcruntime|msvcp|concrt|vccorlib)\d' }
  if ($runtime) {
    Write-Host "::error::$path imports the VC++ runtime: $($runtime -join ', ')"
    $failed = $true
  }
}
if ($failed) { exit 1 }
