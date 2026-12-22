$ErrorActionPreference = "Stop"
$pgBin = Split-Path (Get-Command psql).Source
$cluster = Join-Path $env:LOCALAPPDATA "ProwiderPg17"
if (!(Test-Path (Join-Path $cluster "PG_VERSION"))) {
  & (Join-Path $pgBin "initdb.exe") -D $cluster -U prowider -A trust --locale=C --encoding=UTF8
  if ($LASTEXITCODE -ne 0) { throw "initdb failed" }
  Add-Content (Join-Path $cluster "postgresql.conf") "`nlisten_addresses = '127.0.0.1'`nport = 55432"
}
& (Join-Path $pgBin "pg_ctl.exe") status -D $cluster
if ($LASTEXITCODE -ne 0) {
  & (Join-Path $pgBin "pg_ctl.exe") start -D $cluster -l (Join-Path $cluster "server.log") -w
  if ($LASTEXITCODE -ne 0) { throw "PostgreSQL failed to start" }
}
foreach ($db in @("prowider", "prowider_test", "prowider_browser_test")) {
  $exists = & (Join-Path $pgBin "psql.exe") -h 127.0.0.1 -p 55432 -U prowider -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname = '$db'"
  if ($exists -ne "1") {
    & (Join-Path $pgBin "createdb.exe") -h 127.0.0.1 -p 55432 -U prowider $db
    if ($LASTEXITCODE -ne 0) { throw "Could not create $db" }
  }
}
if (!(Test-Path ".env.local")) {
  $session = node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))"
  $webhook = node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))"
  $admin = node -e "process.stdout.write(require('crypto').randomBytes(18).toString('hex'))"
  @(
    "DATABASE_URL=postgresql://prowider@127.0.0.1:55432/prowider",
    "TEST_DATABASE_URL=postgresql://prowider@127.0.0.1:55432/prowider_test",
    "ADMIN_PASSWORD=$admin",
    "SESSION_SECRET=$session",
    "WEBHOOK_SECRET=$webhook"
  ) | Set-Content .env.local
}
