param(
    [switch]$Check,
    [switch]$AgentOnly,
    [ValidatePattern('^https://[a-z0-9-]+\.ngrok-free\.(dev|app)/?$')]
    [string]$Url = 'https://semiconical-unscarcely-corrie.ngrok-free.dev'
)
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
    if ($AgentOnly) {
        if ($Check) { throw 'Run -Check and -AgentOnly separately.' }
        Write-Host 'Starting only ngrok. Run Start-Demo-Ngrok.ps1 in a second PowerShell window.'
        & ngrok http 3000 --url $Url --inspect=false
        if ($LASTEXITCODE) { throw "ngrok exited with code $LASTEXITCODE. Check the agent message above." }
        return
    }
    if (-not (Get-Command node -CommandType Application -ErrorAction SilentlyContinue)) {
        throw 'Install Node.js 24 LTS or newer.'
    }
    if (-not (Get-Command ngrok -CommandType Application -ErrorAction SilentlyContinue)) {
        Write-Warning 'ngrok is missing from PATH. To go online, install ngrok or start the matching agent separately.'
    }
    foreach ($project in @('Web/backend', 'Web/frontend')) {
        if (-not (Test-Path -LiteralPath "$project/node_modules")) {
            throw 'Run .\Start-Demo.ps1 -Setup once, then stop it before starting the public demo.'
        }
        & npm.cmd --prefix $project run build
        if ($LASTEXITCODE) { throw "Could not build $project." }
    }
    if ($Check) {
        & node --test Web/backend/dist/quick-tunnel.test.js Web/backend/dist/ngrok.test.js
        if ($LASTEXITCODE) { throw 'ngrok demo checks failed.' }
        Write-Host 'Offline checks passed. This check does not start ngrok or test your account.'
        return
    }
    Write-Host "Public demo at $Url. Keep admin and device credentials private."
    & node '--env-file-if-exists=Web/backend/.env' 'scripts/start-demo.mjs' '--ngrok' $Url
    if ($LASTEXITCODE) { throw "ngrok demo exited with code $LASTEXITCODE." }
} finally {
    Pop-Location
}
