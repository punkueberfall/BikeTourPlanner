# Starts the local BRouter server on http://localhost:17777
# Every tile in data/segments covers 5 x 5 degrees and is ready to use: more tiles, more world, no import.
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot

$java = Get-ChildItem -Path (Join-Path $root 'vendor') -Recurse -Filter 'java.exe' |
    Select-Object -First 1 -ExpandProperty FullName
$jar = Get-ChildItem -Path (Join-Path $root 'vendor') -Recurse -Filter 'brouter-*-all.jar' |
    Select-Object -First 1 -ExpandProperty FullName

if (-not $java) { throw "portable JDK not found under routing/vendor" }
if (-not $jar)  { throw "brouter-*-all.jar not found under routing/vendor" }
if (-not (Test-Path (Join-Path $root 'data/segments/*.rd5'))) { throw "no .rd5 tiles in routing/data/segments" }

# the tag list belongs to the BRouter version and has to lie next to the profile
Copy-Item (Join-Path (Split-Path $jar) 'profiles2/lookups.dat') (Join-Path $root 'profiles')

$heap = if ($env:BROUTER_HEAP) { $env:BROUTER_HEAP } else { '2g' }
Push-Location $root
try {
    # 8 s are plenty for 200 km; a point in the sea would otherwise block a core for as long as allowed
    # 64 requests at once: with fewer, BRouter stops the oldest one while a search is running
    & $java "-Xmx$heap" '-DusePOSTRequests=true' '-DmaxRunningTime=8' '-DmemoryClass=64' -cp $jar `
        btools.server.RouteServer data/segments profiles profiles 17777 64 127.0.0.1
} finally {
    Pop-Location
}
