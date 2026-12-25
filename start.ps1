# Starts everything in one window and opens the app. Started by double-clicking Starten.cmd.
# Closing the window or Ctrl+C stops both servers.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
# 3001, so that the BRouter version runs next to the GraphHopper one
$env:PORT = if ($env:PORT) { $env:PORT } else { '3001' }
$app = "http://localhost:$env:PORT"
$log = Join-Path $PSScriptRoot 'routing/logs/start.log'

function Test-Url($url) {
    try { (Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200 } catch { $false }
}

$routing = $null
try {
    if (Test-Url 'http://localhost:17777/robots.txt') {
        Write-Host 'Routing-Server: ist schon an'
    } else {
        Write-Host 'Routing-Server startet ' -NoNewline
        New-Item -ItemType Directory -Force (Split-Path $log) | Out-Null
        $serve = Join-Path $PSScriptRoot 'routing/serve.ps1'
        $routing = Start-Process powershell -NoNewWindow -PassThru -RedirectStandardOutput $log -RedirectStandardError "$log.err" `
            -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$serve`""
        while (-not (Test-Url 'http://localhost:17777/robots.txt')) {
            if ($routing.HasExited) {
                Write-Host ''
                Get-Content "$log.err", $log -Tail 8 | Write-Host
                throw 'Der Routing-Server ist nicht gestartet. Mehr dazu steht oben und in der README unter "First-time setup".'
            }
            Write-Host '.' -NoNewline
            Start-Sleep -Seconds 1
        }
        Write-Host ' bereit'
    }

    if (Test-Url $app) {
        Write-Host 'Die App ist schon an.'
        Start-Process $app
        # this window only has to stay when it runs the routing server
        if ($routing) { $routing.WaitForExit() }
        exit 0
    }

    Set-Location (Join-Path $PSScriptRoot 'web')
    if (-not (Test-Path 'node_modules')) {
        Write-Host 'Pakete werden installiert ...'
        npm.cmd ci --no-fund --no-audit
        if ($LASTEXITCODE) { throw 'npm ci ist fehlgeschlagen.' }
    }
    # node directly, because npx sometimes hangs before it starts anything
    $vite = 'node_modules/vite/bin/vite.js'
    # takes about a second, so the app always matches the code
    node $vite build --logLevel warn
    if ($LASTEXITCODE) { throw 'Die App konnte nicht gebaut werden.' }

    Write-Host "`nBikeTourPlanner: $app"
    Write-Host "Zum Beenden dieses Fenster schliessen.`n"
    node $vite preview --open --logLevel warn
    if ($LASTEXITCODE) { throw "Die App konnte nicht starten. Belegt ein anderes Programm Port ${env:PORT}?" }
} catch {
    Write-Host $_ -ForegroundColor Red
    exit 1
} finally {
    if ($routing -and -not $routing.HasExited) { taskkill.exe /PID $routing.Id /T /F | Out-Null }
}
