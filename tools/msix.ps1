# Packs the program for the Microsoft Store. The Store signs the package, so it cannot be installed before that.
#
#   tools/msix.ps1 -Version 1.2.0.0 -Name 12345Name.App -Publisher "CN=..." -PublisherName "..."
#
# Build the program first:
#   $env:COFF_CHANNEL = 'store'; npx tauri build --config src-tauri/tauri.store.json      (in apps/desktop)
# Needs the Windows SDK.
param(
    [Parameter(Mandatory)][string]$Version,
    [Parameter(Mandatory)][string]$Name,
    [Parameter(Mandatory)][string]$Publisher,
    [Parameter(Mandatory)][string]$PublisherName,
    [string]$Out = 'Coff.dev.msix'
)
$ErrorActionPreference = 'Stop'
$shell = Join-Path $PSScriptRoot '../apps/desktop/src-tauri'

$sdk = Get-ChildItem "${env:ProgramFiles(x86)}/Windows Kits/10/bin/10.*/x64/makeappx.exe" | Sort-Object { [version]$_.Directory.Parent.Name } | Select-Object -Last 1
if (-not $sdk) { throw 'The Windows SDK is missing.' }
function Invoke-Sdk([string]$Tool, [string[]]$Words) {
    & (Join-Path $sdk.DirectoryName $Tool) @Words
    if ($LASTEXITCODE) { throw "$Tool failed ($LASTEXITCODE)" }
}

$work = Join-Path ([IO.Path]::GetTempPath()) "coff-msix-$PID"
$files = Join-Path $work 'files'
New-Item -ItemType Directory $files | Out-Null
Copy-Item (Join-Path $shell 'target/release/coff.exe') $files
Copy-Item (Join-Path $shell 'store/images') $files -Recurse

$manifest = Get-Content (Join-Path $shell 'store/AppxManifest.xml') -Raw
foreach ($pair in @(('NAME', $Name), ('PUBLISHER', $Publisher), ('VERSION', $Version), ('PUBLISHER_NAME', $PublisherName))) {
    $manifest = $manifest.Replace("{$($pair[0])}", [Security.SecurityElement]::Escape($pair[1]))
}
Set-Content (Join-Path $files 'AppxManifest.xml') $manifest -Encoding utf8

# The index of the pictures in their sizes. One package holds all of them.
$config = Join-Path $work 'priconfig.xml'
Invoke-Sdk 'makepri.exe' @('createconfig', '/cf', $config, '/dq', 'en-US', '/o')
$xml = [xml](Get-Content $config -Raw)
$split = $xml.SelectSingleNode('//packaging')
if ($split) { [void]$split.ParentNode.RemoveChild($split) }
$xml.Save($config)
Invoke-Sdk 'makepri.exe' @('new', '/pr', $files, '/cf', $config, '/mn', (Join-Path $files 'AppxManifest.xml'), '/of', (Join-Path $files 'resources.pri'), '/o')

Invoke-Sdk 'makeappx.exe' @('pack', '/d', $files, '/p', $Out, '/o')
Write-Output "Packed $Out"
