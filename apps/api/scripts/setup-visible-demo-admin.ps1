param([switch]$ShowPassword)

# This script is intentionally limited to the local visible demo database.
# The encrypted file can only be decrypted by the same Windows account.
$ErrorActionPreference = 'Stop'
$api = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$data = Join-Path $api 'data\visible-demo'
$credentialFile = Join-Path $data 'site-admin-credential.dpapi'
$demoUrl = 'postgresql://zanqela_demo@127.0.0.1:55433/postgres'
$email = 'admin@zanqela.test'

if ($ShowPassword) {
  if (-not (Test-Path -LiteralPath $credentialFile)) { throw 'No saved demo administrator credential exists.' }
  $clear = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($credentialFile), $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
  try { Write-Output "Administrator email: $email"; Write-Output ("Password: " + [Text.Encoding]::UTF8.GetString($clear)) }
  finally { [Array]::Clear($clear, 0, $clear.Length) }
  return
}

$pgBin = 'C:\Program Files\PostgreSQL\18\bin'
$psql = Join-Path $pgBin 'psql.exe'
$dump = Join-Path $pgBin 'pg_dump.exe'
$node = Join-Path $env:LOCALAPPDATA 'NoorAndroid\node-v22.23.5-win-x64\node.exe'
if (-not (Test-Path -LiteralPath (Join-Path $data 'postgres\PG_VERSION'))) { throw 'Visible demo database is missing; refusing setup.' }
if (Test-Path -LiteralPath $credentialFile) { throw 'A demo administrator credential file already exists; refusing to replace it.' }
if (-not (Test-Path -LiteralPath $psql) -or -not (Test-Path -LiteralPath $dump) -or -not (Test-Path -LiteralPath $node)) { throw 'The demo PostgreSQL tools or Node runtime are missing.' }
$health = Invoke-RestMethod -Uri 'http://127.0.0.1:4196/api/health' -TimeoutSec 5
if (-not $health.preview) { throw 'The local PostgreSQL demo API is not running.' }
$existing = & $psql $demoUrl -X -A -t -v 'ON_ERROR_STOP=1' -c "SELECT count(*) FROM users WHERE role='admin' OR email='admin@zanqela.test'"
if ($LASTEXITCODE -ne 0 -or ($existing | Out-String).Trim() -ne '0') { throw 'An administrator or the demo email already exists; refusing to change it.' }
$backupFile = Join-Path $data ('before-demo-admin-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.dump')
& $dump $demoUrl --format=custom --file=$backupFile
if ($LASTEXITCODE -ne 0) { throw 'Could not back up the demo database; setup was not started.' }

$random = [byte[]]::new(32)
[Security.Cryptography.RandomNumberGenerator]::Fill($random)
$password = [Convert]::ToBase64String($random).TrimEnd('=').Replace('+','-').Replace('/','_')
[Array]::Clear($random, 0, $random.Length)
$clear = [Text.Encoding]::UTF8.GetBytes($password)
try { $protected = [Security.Cryptography.ProtectedData]::Protect($clear, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser) }
finally { [Array]::Clear($clear, 0, $clear.Length) }
$stream = [IO.File]::Open($credentialFile, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
try { $stream.Write($protected, 0, $protected.Length) } finally { $stream.Dispose(); [Array]::Clear($protected, 0, $protected.Length) }
try {
  $env:DATABASE_URL = $demoUrl
  $env:NOOR_ADMIN_EMAIL = $email
  $env:NOOR_ADMIN_PASSWORD = $password
  $bootstrapOutput = & $node (Join-Path $PSScriptRoot 'bootstrap-postgres-admin.js') 2>&1
  if ($LASTEXITCODE -ne 0) { throw 'The bootstrap refused or failed. The encrypted credential file was retained for review; no existing admin was replaced.' }
  $login = Invoke-RestMethod -Uri 'http://127.0.0.1:4196/api/auth/login' -Method Post -ContentType 'application/json' -Body (@{ email=$email; password=$password } | ConvertTo-Json -Compress) -TimeoutSec 10
  if ($login.user.role -ne 'admin' -or -not $login.token) { throw 'The account was created but the demo API did not confirm administrator access.' }
  try { $null = Invoke-RestMethod -Uri 'http://127.0.0.1:4196/api/auth/logout' -Method Post -Headers @{ Authorization = 'Bearer ' + $login.token } -TimeoutSec 10 } catch { }
  Write-Output 'Local demo administrator created and verified. Credential is encrypted for this Windows user.'
} finally {
  Remove-Item Env:DATABASE_URL, Env:NOOR_ADMIN_EMAIL, Env:NOOR_ADMIN_PASSWORD -ErrorAction SilentlyContinue
  $password = $null
}
