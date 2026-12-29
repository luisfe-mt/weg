# Installs the built installer on a CI machine and checks what it put on disk.
# Run from the repository root after `npm run tauri build`.
$ErrorActionPreference = "Stop"
$setup = @(Get-ChildItem src-tauri/target/release/bundle/nsis/*-setup.exe)
if ($setup.Count -ne 1) { throw "Expected one installer, found $($setup.Count)" }
# /S installs silently.
$run = Start-Process -FilePath $setup[0].FullName -ArgumentList "/S" -Wait -PassThru
if ($run.ExitCode -ne 0) { throw "The installer failed with code $($run.ExitCode)" }
# A per-user install lands here; one for all users would not.
$installed = Join-Path $env:LOCALAPPDATA "Weg"
if (-not (Test-Path (Join-Path $installed "weg.exe"))) { throw "Weg was not installed in $installed" }
node scripts/check-bundle.mjs $installed $setup[0].FullName
if ($LASTEXITCODE -ne 0) { throw "The bundle check failed" }
