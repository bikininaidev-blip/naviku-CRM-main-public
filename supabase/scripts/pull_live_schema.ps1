param(
    [string]$ExpectedProjectRef = "imbildjnexfchapoaojd",
    [switch]$DumpPublicData
)

$ErrorActionPreference = "Stop"

if (-not $env:SUPABASE_DB_PASSWORD) {
    throw "SUPABASE_DB_PASSWORD is not set. Set it first, then run this script again."
}

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\\..")
$linkedRefPath = Join-Path $repoRoot "supabase\\.temp\\project-ref"

if (-not (Test-Path $linkedRefPath)) {
    throw "Linked project ref was not found at supabase/.temp/project-ref. Run: supabase link --project-ref $ExpectedProjectRef"
}

$linkedRef = (Get-Content $linkedRefPath -Raw).Trim()
if ($linkedRef -ne $ExpectedProjectRef) {
    throw "This repo is linked to '$linkedRef', expected '$ExpectedProjectRef'. Run: supabase link --project-ref $ExpectedProjectRef"
}

Push-Location $repoRoot
try {
    Write-Host "Checking migration state for project '$linkedRef'..."
    supabase migration list --linked

    Write-Host "Pulling remote schema diff into a new local migration..."
    supabase db pull --linked

    Write-Host "Migration state after pull:"
    supabase migration list --linked

    if ($DumpPublicData) {
        $seedPath = "supabase/seed.sql"
        Write-Host "Dumping public schema data to $seedPath..."
        supabase db dump --linked --data-only --schema public --file $seedPath
    }

    Write-Host "Done."
}
finally {
    Pop-Location
}