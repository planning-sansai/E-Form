param([ValidateRange(1024,65535)][int]$Port = 8080)
$ErrorActionPreference = 'Stop'
$phpPath = 'C:\xampp8.2\php\php.exe'
if (-not (Test-Path -LiteralPath $phpPath)) {
    $phpPath = (Get-Command php.exe -ErrorAction Stop).Source
}
$webRoot = Join-Path $PSScriptRoot 'dist\browser'
if (-not (Test-Path -LiteralPath (Join-Path $webRoot 'api.php'))) {
    throw 'Run npm.cmd ci and npm.cmd run build in the project before starting.'
}
if (-not $env:EFORM_STORAGE_DIR) {
    $env:EFORM_STORAGE_DIR = Join-Path $PSScriptRoot 'eform-private'
}
$uploadTmp = Join-Path $env:EFORM_STORAGE_DIR 'upload-tmp'
New-Item -ItemType Directory -Force -Path $uploadTmp | Out-Null
Write-Host "Form: http://127.0.0.1:$Port/"
Write-Host "Finance: http://127.0.0.1:$Port/?finance"
& $phpPath -d display_errors=0 -d "upload_tmp_dir=$uploadTmp" -d upload_max_filesize=5M -d post_max_size=32M -S "127.0.0.1:$Port" -t $webRoot
