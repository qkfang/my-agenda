#Requires -Version 7
<#
.SYNOPSIS
Runs the web app on this computer against the deployed Function App.

.DESCRIPTION
Uses your "az login" and the currently selected Azure CLI subscription. Like the
published app, it reads the data through the Function App, and changes you make here
are made in your real mailboxes and calendars. Press Ctrl+C to stop it.

.PARAMETER ReadOnly
Runs with a key that can only read, so nothing can be changed.

.EXAMPLE
.\script\run.ps1

.EXAMPLE
.\script\run.ps1 -ReadOnly -Port 9000
#>
[CmdletBinding()]
param(
  [switch] $ReadOnly,
  [ValidateRange(1, 65535)]
  [int] $Port = 8080,
  [string] $ResourceGroupName = 'rg-my-agenda',
  [string] $FunctionAppName = 'func-myag'
)

$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot '..\src\web'

function Invoke-Tool([string] $Name) {
  & $Name @args
  if ($LASTEXITCODE -ne 0) { throw "Command failed: $Name $($args[0..2] -join ' ')" }
}

# The settings, including the function key, must not stay in your terminal afterwards.
$saved = @{}
foreach ($name in 'FUNCTION_URL', 'FUNCTION_KEY', 'FUNCTION_READ_ONLY', 'PORT') {
  $saved[$name] = [Environment]::GetEnvironmentVariable($name)
}

# npm.ps1 loses the arguments when called through a variable.
$npm = @(Get-Command npm -CommandType Application)[0].Source
Push-Location $source
try {
  $env:PORT = $Port
  $env:FUNCTION_URL = "https://$FunctionAppName.azurewebsites.net"
  $env:FUNCTION_READ_ONLY = $ReadOnly ? 'true' : $null
  # Read-only uses the key of the data APIs alone; otherwise the web app's own key.
  $env:FUNCTION_KEY = $ReadOnly `
    ? (Invoke-Tool az functionapp function keys list --resource-group $ResourceGroupName `
        --name $FunctionAppName --function-name mailData --query default --output tsv --only-show-errors)
    : (Invoke-Tool az functionapp keys list --resource-group $ResourceGroupName `
        --name $FunctionAppName --query functionKeys.web --output tsv --only-show-errors)
  if (-not $env:FUNCTION_KEY) { throw "$FunctionAppName has no key for the web app. Run deploy.ps1." }

  if (-not (Test-Path node_modules)) { Invoke-Tool $npm ci }

  $mode = $ReadOnly ? 'read-only' : 'changes are made in your real mailboxes'
  Write-Host "Open http://localhost:$Port ($mode). Press Ctrl+C to stop."
  Invoke-Tool $npm start
}
finally {
  Pop-Location
  foreach ($name in $saved.Keys) {
    if ($null -eq $saved[$name]) { Remove-Item "Env:$name" -ErrorAction Ignore }
    else { Set-Item "Env:$name" $saved[$name] }
  }
}
