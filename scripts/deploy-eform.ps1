param([switch]$PrepareOnly)

$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$winScp = 'C:\Program Files (x86)\WinSCP\WinSCP.com'
$savedSession = 'school-server'
$serverHostKey = 'ssh-ed25519 255 DDhLH0/WI2JpE0ju2U2ICQpWrK7oetvblGujkhwlVqw'
$remoteDir = '/opt/lampp/htdocs/E-Form'
$backupDir = '/opt/lampp/eform-deploy-backups'
$release = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + ([guid]::NewGuid().ToString('N').Substring(0,8))
$workDir = Join-Path ([IO.Path]::GetTempPath()) "E-Form-deploy-$release"
$package = Join-Path $workDir 'E-Form'
$backup = "$backupDir/E-Form-before-$release.tar.gz"

if (-not $PrepareOnly -and -not (Test-Path -LiteralPath $winScp -PathType Leaf)) {
    throw "WinSCP.com not found: $winScp"
}

Push-Location $project
try {
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw 'Build failed. No files were uploaded.' }
} finally {
    Pop-Location
}

$build = Join-Path $project 'dist/browser'
foreach ($required in @('api.php','index.html','assets/layout.json','assets/original.pdf')) {
    if (-not (Test-Path -LiteralPath (Join-Path $build $required) -PathType Leaf)) {
        throw "Build is missing $required. No files were uploaded."
    }
}
$bundles = @(Get-ChildItem -LiteralPath $build -File | Where-Object {
    $_.Name -match '^(main|chunk)(-[A-Z0-9]+)?\.js$|^styles(-[A-Z0-9]+)?\.css$'
})
if (-not ($bundles.Name -match '^main(-[A-Z0-9]+)?\.js$') -or
    -not ($bundles.Name -match '^styles(-[A-Z0-9]+)?\.css$')) {
    throw 'Build is missing its main JavaScript or stylesheet. No files were uploaded.'
}
New-Item -ItemType Directory -Path $package -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $build 'assets') -Destination $package -Recurse
foreach ($file in $bundles) {
    Copy-Item -LiteralPath $file.FullName -Destination $package
}
Copy-Item -LiteralPath (Join-Path $build 'api.php'),(Join-Path $build 'index.html') -Destination $package

# On the school server api.php lives under htdocs/E-Form, not dist/browser.
$api = Join-Path $package 'api.php'
$source = [IO.File]::ReadAllText($api)
$localStorage = 'dirname(__DIR__) . DIRECTORY_SEPARATOR . ''eform-private'''
$schoolStorage = 'dirname(__DIR__, 2) . DIRECTORY_SEPARATOR . ''eform-private'''
if ([regex]::Matches($source,[regex]::Escape($localStorage)).Count -ne 1) {
    throw 'Unexpected PHP storage configuration. No files were uploaded.'
}
[IO.File]::WriteAllText($api,$source.Replace($localStorage,$schoolStorage),[Text.UTF8Encoding]::new($false))

if ($PrepareOnly) {
    Write-Host "Prepared files at $package"
    return
}

Write-Host "Uploading E-Form to $remoteDir using $savedSession"
$commands = @(
    'option batch abort',
    'option confirm off',
    "open `"$savedSession`" -hostkey=`"$serverHostKey`"",
    "cd `"$remoteDir`"",
    "call mkdir -p `"$backupDir`"",
    "call tar -czf `"$backup`" -C /opt/lampp/htdocs E-Form",
    "call test -s `"$backup`"",
    "put -transfer=binary `"$package\assets`" `"$remoteDir/`""
)
foreach ($file in (Get-ChildItem -LiteralPath $package -File | Where-Object Name -ne 'index.html')) {
    $commands += "put -transfer=binary `"$($file.FullName)`" `"$remoteDir/$($file.Name)`""
}
$commands += "put -transfer=binary `"$package\index.html`" `"$remoteDir/index.html`""
$commands += 'exit'

$commandFile = Join-Path $workDir 'winscp.txt'
$log = Join-Path $workDir 'winscp.log'
try {
    [IO.File]::WriteAllLines($commandFile,[string[]]$commands,[Text.UTF8Encoding]::new($true))
    & $winScp "/script=$commandFile" "/log=$log" '/loglevel=0' '/nointeractiveinput'
    if ($LASTEXITCODE -ne 0) { throw "WinSCP failed. Check the log at $log" }
} finally {
    if (Test-Path -LiteralPath $commandFile) { Remove-Item -LiteralPath $commandFile }
}

Write-Host "Upload complete. Backup: $backup"
Write-Host 'Open https://sansai.ac.th/E-Form/ and press Ctrl+F5.'
