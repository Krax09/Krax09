# HyperOS Lite для Windows: powershell -ExecutionPolicy Bypass -File debloat.ps1
Set-Location $PSScriptRoot
if (-not (Get-Command adb -ErrorAction SilentlyContinue)) { Write-Host "Нет adb: распакуйте Platform Tools и добавьте в PATH."; exit 1 }
$lists = if ($args.Count) { $args } else { "lists\1-ads.txt","lists\2-widgets.txt","lists\3-apps.txt" }
$installed = (adb shell pm list packages) -replace '^package:','' | ForEach-Object { $_.Trim() }
$log = "removed-$(Get-Date -Format yyyyMMdd-HHmmss).txt"
foreach ($list in $lists) {
  Write-Host "== $list"
  Get-Content $list -Encoding UTF8 | ForEach-Object { ($_ -replace '#.*','').Trim() } |
    Where-Object { $_ } | ForEach-Object { ($_ -split '\s+')[0] } |
    Where-Object { $installed -contains $_ } | ForEach-Object {
      $out = (adb shell pm uninstall -k --user 0 $_ | Out-String).Trim()
      Write-Host "  ${_}: $out"
      if ($out -eq "Success") { Add-Content $log $_ }
    }
}
Write-Host "Готово. Список удалённого: $log"
