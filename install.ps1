# Install the Windows x64 build from this directory. Never change hook trust
# or enable model requests on the user's behalf.
[CmdletBinding()]
param([switch]$FromSource)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Use this installer from PowerShell on Windows.' }
$cli = Get-Command -Name codex -CommandType Application -ErrorAction Stop | Select-Object -First 1
$exe = Join-Path $PSScriptRoot 'plugin\did-you-though.exe'
if ($FromSource) {
    Push-Location -LiteralPath $PSScriptRoot
    try {
        $build = Join-Path $PSScriptRoot 'target'
        cargo build --release --locked --target-dir $build
        if ($LASTEXITCODE -ne 0) { throw 'Rust build failed.' }
        Copy-Item -LiteralPath (Join-Path $build 'release\did-you-though.exe') -Destination $exe
    } finally { Pop-Location }
}
if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) {
    throw 'Extract the Windows x64 release archive, or install Rust and use .\install.ps1 -FromSource.'
}
$mode = & $exe status 'install-check' | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or $null -eq $mode.stats) { throw 'The native plugin did not start.' }
& $cli.Source plugin marketplace add $PSScriptRoot
if ($LASTEXITCODE -ne 0) { throw 'Could not register the local marketplace.' }
& $cli.Source plugin add 'did-you-though@did-you-though-local'
if ($LASTEXITCODE -ne 0) { throw 'Could not install the plugin.' }
Write-Output 'Start a new Codex session, review the four hooks, then submit did-you-though status.'
