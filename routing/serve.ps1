# Starts the local GraphHopper routing server on http://localhost:8989
# First run imports the graph for the OSM extract set in config.yml (datareader.file)
# and downloads SRTM elevation tiles - takes a while.
# Subsequent runs load the cached graph from data/graph-cache and start in seconds.
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot

$java = Get-ChildItem -Path (Join-Path $root 'vendor') -Recurse -Filter 'java.exe' |
    Select-Object -First 1 -ExpandProperty FullName
$jar = Get-ChildItem -Path (Join-Path $root 'vendor') -Filter 'graphhopper-web-*.jar' |
    Select-Object -First 1 -ExpandProperty FullName

if (-not $java) { throw "portable JDK not found under routing/vendor" }
if (-not $jar)  { throw "graphhopper-web-*.jar not found under routing/vendor" }

# Check the OSM extract that config.yml actually reads, so this stays in sync when the region changes.
$osmLine = Select-String -Path (Join-Path $root 'config.yml') -Pattern '^\s*datareader\.file:\s*(\S+)' |
    Select-Object -First 1
if (-not $osmLine) { throw "datareader.file not found in routing/config.yml" }
$osmFile = $osmLine.Matches[0].Groups[1].Value
if (-not (Test-Path (Join-Path $root $osmFile))) {
    throw "routing/$osmFile (datareader.file in config.yml) missing - see README 'First-time setup'"
}

$heap = if ($env:GH_HEAP) { $env:GH_HEAP } else { '6g' }
Write-Host "java: $java"
Write-Host "jar:  $jar"
Write-Host "osm:  $osmFile"
Write-Host "heap: -Xmx$heap"

Push-Location $root
try {
    & $java "-Xmx$heap" '-Ddw.graphhopper.graph.location=data/graph-cache' -jar $jar server config.yml
} finally {
    Pop-Location
}
