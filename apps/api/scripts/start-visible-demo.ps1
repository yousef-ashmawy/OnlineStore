param([string]$PostgresBin = 'C:\Program Files\PostgreSQL\18\bin')

$ErrorActionPreference = 'Stop'
$api = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$root = (Resolve-Path (Join-Path $api '..\..')).Path
$data = Join-Path $api 'data\visible-demo'
$cluster = Join-Path $data 'postgres'
$pgCtl = Join-Path $PostgresBin 'pg_ctl.exe'
$node = Join-Path $env:LOCALAPPDATA 'NoorAndroid\node-v22.23.5-win-x64\node.exe'
if (-not (Test-Path -LiteralPath $node)) { $node = (Get-Command node.exe).Source }
if (-not (Test-Path -LiteralPath (Join-Path $cluster 'PG_VERSION'))) { throw 'The visible-demo PostgreSQL database is missing. Do not create or overwrite it with this script.' }
if (-not (Test-Path -LiteralPath $pgCtl)) { throw 'PostgreSQL 18 was not found; pass -PostgresBin with its bin directory.' }

function Listening([int]$port) { return $null -ne (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue | Select-Object -First 1) }
function Start-Node([string]$workDir, [string[]]$arguments, [string]$name) {
  Start-Process -FilePath $node -ArgumentList $arguments -WorkingDirectory $workDir -WindowStyle Hidden -RedirectStandardOutput (Join-Path $data ($name + '.log')) -RedirectStandardError (Join-Path $data ($name + '-errors.log')) | Out-Null
}

& $pgCtl -D $cluster status *> $null
if ($LASTEXITCODE -ne 0) {
  if (Listening 55433) { throw 'Port 55433 is already in use; the demo database was not started.' }
  & $pgCtl -D $cluster -l (Join-Path $data 'postgres.log') -o '-p 55433 -h 127.0.0.1' -w start
  if ($LASTEXITCODE -ne 0) { throw 'Could not start the demo database.' }
}

$env:NODE_ENV = 'development'
$env:NOOR_POSTGRES_PREVIEW = 'true'
$env:NOOR_DEMO_FULFILLMENT = 'true'
$env:NOOR_TEST_COURIER_ENABLED = 'true'
$env:NOOR_TEST_PAYOUTS_ENABLED = 'true'
$env:NOOR_TEST_PAYOUT_HOLD_DAYS = '0'
$env:NOOR_BOSTA_SELLER_MODE = 'disabled'
$env:NOOR_SELLER_PAYOUT_MODE = 'disabled'
$env:DATABASE_URL = 'postgresql://zanqela_demo@127.0.0.1:55433/postgres'
$env:NOOR_HOST = '127.0.0.1'
$env:PORT = '4196'
$env:NOOR_PUBLIC_URL = 'http://127.0.0.1:5189'
$env:NOOR_PAYMOB_MODE = ''
$env:NOOR_DEMO_PAYMOB = 'true'
$env:NOOR_BOSTA_TRACKING_MODE = 'disabled'
$env:NOOR_BOSTA_ENABLED = 'false'
$env:NOOR_SMTP_HOST = 'local-test.invalid'
$env:NOOR_SMTP_USER = 'test'
$env:NOOR_SMTP_PASSWORD = 'test'
$env:NOOR_MAIL_FROM = 'demo@example.test'
$env:TEST_MAIL_FILE = Join-Path $data 'test-inbox.jsonl'
$env:ZANQELA_DEMO_MAIL_FILE = $env:TEST_MAIL_FILE

if (-not (Listening 4196)) {
  & $node (Join-Path $api 'scripts/migrate-postgres.js')
  if ($LASTEXITCODE -ne 0) { throw 'Could not migrate the demo database.' }
  $previousDemoSeed = $env:ZANQELA_SEED_DEMO_CATALOG
  try {
    $env:ZANQELA_SEED_DEMO_CATALOG = 'true'
    & $node (Join-Path $api 'scripts/seed-expanded-demo.js')
    if ($LASTEXITCODE -ne 0) { throw 'Could not load the demo catalog.' }
  } finally { $env:ZANQELA_SEED_DEMO_CATALOG = $previousDemoSeed }
}

if (-not (Listening 4196)) { Start-Node $api @('--import', './test/mail-mock.js', 'src/server.js') 'api' }
if (-not (Listening 4197)) { Start-Node $api @('scripts/demo-mailbox.js') 'inbox' }
if ((Test-Path -LiteralPath (Join-Path $data 'images')) -and -not (Listening 4198)) { Start-Node $api @('scripts/demo-image-server.js') 'images' }
$env:ZANQELA_API_PROXY = 'http://127.0.0.1:4196'
if (-not (Listening 5189)) { Start-Node (Join-Path $root 'apps\web') @(('"' + (Join-Path $root 'node_modules\vite\bin\vite.js') + '"'), '--host', '127.0.0.1', '--port', '5189', '--strictPort') 'web' }

for ($i = 0; $i -lt 15; $i++) {
  try { $health = Invoke-RestMethod 'http://127.0.0.1:5189/api/health' -TimeoutSec 2; if ($health.preview) { break } } catch {}
  Start-Sleep -Seconds 1
}
if (-not $health.preview) { throw 'The PostgreSQL demo did not become ready. Check the logs in apps/api/data/visible-demo.' }
$adb = Join-Path $env:LOCALAPPDATA 'NoorAndroid\sdk\platform-tools\adb.exe'
if (Test-Path -LiteralPath $adb) {
  $device = & $adb devices | Select-String '^emulator-5554\s+device$'
  if ($device) {
    $installed = & $adb -s emulator-5554 shell pm path com.zanqela.testonly 2>$null
    if ($installed -match 'package:') {
      & $adb -s emulator-5554 reverse tcp:4195 tcp:4196 | Out-Null
      & $adb -s emulator-5554 reverse tcp:5189 tcp:5189 | Out-Null
      if (Listening 4198) { & $adb -s emulator-5554 reverse tcp:4198 tcp:4198 | Out-Null }
    }
  }
}
Write-Output 'Store: http://127.0.0.1:5189/'
Write-Output 'Local test inbox: http://127.0.0.1:4197/'
Write-Output 'Test email, Paymob checkout, seller courier booking and seller payouts are simulated locally. Live integrations require provider setup.'
