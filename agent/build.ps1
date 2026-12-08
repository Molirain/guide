$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$OutDir = Join-Path $ScriptDir "dist"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$Targets = @(
    @{ OS = "linux";   Arch = "amd64"; Ext = "" },
    @{ OS = "linux";   Arch = "arm64"; Ext = "" },
    @{ OS = "windows"; Arch = "amd64"; Ext = ".exe" }
)

Push-Location $ScriptDir
try {
    foreach ($t in $Targets) {
        $OutFile = Join-Path $OutDir ("focusguide-agent-{0}-{1}{2}" -f $t.OS, $t.Arch, $t.Ext)
        Write-Host ("Building {0}..." -f $OutFile)
        $env:CGO_ENABLED = "0"
        $env:GOOS = $t.OS
        $env:GOARCH = $t.Arch
        go build -trimpath -ldflags="-s -w" -o $OutFile .
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }
} finally {
    Remove-Item Env:GOOS -ErrorAction SilentlyContinue
    Remove-Item Env:GOARCH -ErrorAction SilentlyContinue
    Remove-Item Env:CGO_ENABLED -ErrorAction SilentlyContinue
    Pop-Location
}

Write-Host "Build completed. Output files:"
Get-ChildItem $OutDir | Format-Table Name, Length
