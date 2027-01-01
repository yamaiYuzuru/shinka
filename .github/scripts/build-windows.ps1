# Surface native build failures directly in GitHub Checks.
$log = Join-Path $env:RUNNER_TEMP 'shinka-windows.log'
flutter build windows --release 2>&1 | Tee-Object -FilePath $log
$code = $LASTEXITCODE
if ($code -ne 0) {
    $errors = Select-String -Path $log -Pattern 'error|failed|exception|not found' -Context 0,2 |
        Select-Object -First 12
    foreach ($entry in $errors) {
        $message = $entry.ToString().Replace('%','%25').Replace("`r",'%0D').Replace("`n",'%0A')
        Write-Output "::error title=Windows build::$message"
    }
    exit $code
}
