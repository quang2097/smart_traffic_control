param(
    [string]$Firmware,
    [switch]$NoOpen
)
$ErrorActionPreference = 'Stop'
$project = Join-Path $PSScriptRoot 'Embedded'
$build = Join-Path $project '.wokwi-build'
$target = Join-Path $build 'firmware.bin'

function Build-TrafficFirmware {
    $cli = (Get-Command arduino-cli.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    if (-not $cli) {
        $relative = 'Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe'
        $cli = @((Join-Path "$env:USERPROFILE\AppData\Local\Programs" $relative),
                 (Join-Path $env:ProgramFiles $relative)) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    }
    if (-not $cli) { throw 'Install Arduino IDE 2 with ESP32 support or supply -Firmware with your compiled ESP32 .bin.' }

    # Arduino requires the primary .ino name to match its folder. Keep the
    # Wokwi project unchanged and exclude native test sources from the build.
    $sketch = Join-Path $build 'sketch'
    $output = Join-Path $build 'output'
    New-Item -ItemType Directory -Force -Path $sketch, $output | Out-Null
    foreach ($file in 'sketch.ino', 'StrictController.h', 'MirrorController.h') {
        Copy-Item -LiteralPath (Join-Path $project $file) -Destination $sketch -Force
    }

    # Put missing Library Manager dependencies in the ignored build folder,
    # leaving the user's Arduino sketchbook and library versions untouched.
    $previous = $env:ARDUINO_DIRECTORIES_USER
    $local = Join-Path $build 'arduino'
    $libraries = Join-Path $local 'libraries'
    New-Item -ItemType Directory -Force -Path $libraries | Out-Null
    $listing = & $cli lib list --json
    if ($LASTEXITCODE) { throw 'Arduino CLI could not list installed libraries.' }
    $installed = ($listing | ConvertFrom-Json).installed_libraries.library.name
    try {
        $env:ARDUINO_DIRECTORIES_USER = $local
        foreach ($dependency in 'TM1637@1.2.0', 'ArduinoJson@7.4.3') {
            $name = $dependency.Split('@')[0]
            if ($installed -contains $name -or (Test-Path -LiteralPath (Join-Path $libraries "$name\library.properties"))) { continue }
            & $cli lib install $dependency
            if ($LASTEXITCODE) { throw "Cannot install $dependency. Try -Firmware with your compiled Wokwi ESP32 .bin." }
        }
    } finally {
        $env:ARDUINO_DIRECTORIES_USER = $previous
    }
    & $cli compile --fqbn esp32:esp32:esp32 --build-property 'compiler.cpp.extra_flags=-DTRAFFIC_WOKWI_LOCAL' --libraries $libraries --output-dir $output $sketch
    if ($LASTEXITCODE) { throw 'Build failed. Check the Espressif ESP32 board package in Arduino IDE, or supply -Firmware with an existing .bin.' }
}

if (-not $Firmware) {
    Build-TrafficFirmware
    $Firmware = Join-Path $build 'output\sketch.ino.bin'
}
$file = Get-Item -LiteralPath $Firmware
if ($file.Extension -ne '.bin' -or $file.Length -lt 24 -or $file.Length -gt 4194304) {
    throw 'Select the compiled ESP32 application .bin for this project.'
}
$bytes = [System.IO.File]::ReadAllBytes($file.FullName)
$imageText = [Text.Encoding]::ASCII.GetString($bytes)
if ($bytes[0] -ne 0xe9 -or [BitConverter]::ToUInt16($bytes, 12) -ne 0 -or
    -not $imageText.Contains('/api/embedded/exchange')) {
    throw 'Expected an ESP32 traffic controller application .bin. Check the project and board type.'
}
New-Item -ItemType Directory -Force -Path $build | Out-Null
if ($file.FullName -ne $target) { Copy-Item -LiteralPath $file.FullName -Destination $target -Force }
Write-Host "Prepared $target"
Write-Host 'Keep your demo on port 3000. Stop the browser simulation before using the same device in VS Code.'
Write-Host 'In VS Code press F1, select Wokwi: Start Simulator, then select Wokwi Terminal in the Terminal panel.'
if ($imageText.Contains('JSON and token are visible.')) {
    Write-Host 'Wokwi Terminal shows the full JSON, including your token. Keep the terminal private.'
} elseif ($imageText.Contains('Serial input OK.')) {
    Write-Warning 'This firmware hides input. Run .\Start-Wokwi-Local.ps1 without -Firmware to show the JSON in Wokwi Terminal.'
} else {
    Write-Warning 'This firmware predates the serial input check. If Enter does nothing, rebuild with .\Start-Wokwi-Local.ps1 without -Firmware.'
}
Write-Host 'Paste the one-line JSON into Wokwi Terminal and press Enter. Use http://host.wokwi.internal:3000 as the server.'
if (-not $NoOpen) {
    if (Get-Command code -CommandType Application -ErrorAction SilentlyContinue) {
        & code --new-window $project
    } else {
        Write-Host "Open this folder in VS Code: $project"
    }
}
