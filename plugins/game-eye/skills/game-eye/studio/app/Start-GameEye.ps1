[CmdletBinding()]
param(
    [string[]] $Projects = @(),
    [string] $Runtime,
    [switch] $Demo,
    [switch] $AllowPlay,
    [switch] $AllowControl,
    [switch] $Help
)
$ErrorActionPreference = 'Stop'
$node = (Get-Command -Name node -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$launch = @((Join-Path $PSScriptRoot 'run.mjs'))
foreach ($project in $Projects) {
    $launch += '--root'
    $launch += (Resolve-Path -LiteralPath $project).Path
}
if ($Demo -or $Projects.Count -eq 0) { $launch += '--demo' }
if ($Help) { $launch += '--help' }
if ($AllowPlay) { $launch += '--allow-play' }
if ($AllowControl) { $launch += '--allow-control' }

$originalPath = $env:NODE_PATH
try {
    if ($Runtime) { $env:NODE_PATH = (Resolve-Path -LiteralPath $Runtime).Path }
    & $node @launch
    if ($LASTEXITCODE -ne 0) { throw "Game Eye exited with status $LASTEXITCODE." }
}
finally {
    $env:NODE_PATH = $originalPath
}
