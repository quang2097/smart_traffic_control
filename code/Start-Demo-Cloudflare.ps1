param(
    [switch]$Check,
    [ValidatePattern('^https://[a-z0-9-]+\.trycloudflare\.com/?$')]
    [string]$TestUrl
)
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
    if (-not (Get-Command node -CommandType Application -ErrorAction SilentlyContinue)) {
        throw 'Install Node.js 24 LTS or newer.'
    }
    if ($TestUrl) {
        if ($Check) { throw 'Use -Check for offline checks or -TestUrl for a running demo.' }
        & node 'scripts/test-esp32-tunnel.mjs' $TestUrl
        # The checker already printed the failing step and suggested action.
        exit $LASTEXITCODE
    }
    if (-not (Get-Command cloudflared -CommandType Application -ErrorAction SilentlyContinue)) {
        throw 'Install cloudflared and reopen PowerShell: winget install --id Cloudflare.cloudflared'
    }
    & cloudflared --version
    if ($LASTEXITCODE) { throw 'Could not run cloudflared.' }

    # A previously prepared demo may still have the local-only server and UI.
    foreach ($project in @('Web/backend', 'Web/frontend')) {
        if (-not (Test-Path -LiteralPath "$project/node_modules")) {
            throw 'Run .\Start-Demo.ps1 -Setup once, then stop it before starting the public demo.'
        }
        & npm.cmd --prefix $project run build
        if ($LASTEXITCODE) { throw "Could not build $project." }
    }
    if ($Check) {
        & node --test Web/backend/dist/quick-tunnel.test.js
        if ($LASTEXITCODE) { throw 'Cloudflare demo checks failed.' }
        Write-Host 'Offline checks passed. No website, database or public tunnel was started.'
        return
    }
    Write-Host 'Public demo: anyone with the temporary link can reach the site. Keep admin and ESP32 credentials private.'
    & node '--env-file-if-exists=Web/backend/.env' 'scripts/start-demo.mjs' '--cloudflare'
    if ($LASTEXITCODE) { throw "Cloudflare demo exited with code $LASTEXITCODE." }
} finally {
    Pop-Location
}
