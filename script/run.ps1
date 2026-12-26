#Requires -Version 7
<#
.SYNOPSIS
Runs the web app on this computer against the deployed database.

.DESCRIPTION
Uses your "az login" and the currently selected Azure CLI subscription. Like the
published app, changes you make here are made in your real mailboxes and calendars,
through the Function App. Press Ctrl+C to stop it.

.PARAMETER ReadOnly
Runs without the Function App settings, so nothing can be changed.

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
  [string] $CosmosAccountName = 'cosmos-myag',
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
foreach ($name in 'COSMOS_ENDPOINT', 'COSMOS_DATABASE', 'COSMOS_CONTAINER', 'COSMOS_ARCHIVE_CONTAINER',
  'COSMOS_ACTIONS_CONTAINER', 'COSMOS_SPAM_CONTAINER', 'COSMOS_CONFIG_CONTAINER', 'FUNCTION_URL', 'FUNCTION_KEY',
  'PORT') {
  $saved[$name] = [Environment]::GetEnvironmentVariable($name)
}

# npm.ps1 loses the arguments when called through a variable.
$npm = @(Get-Command npm -CommandType Application)[0].Source
Push-Location $source
try {
  $env:COSMOS_ENDPOINT = Invoke-Tool az cosmosdb show --resource-group $ResourceGroupName `
    --name $CosmosAccountName --query documentEndpoint --output tsv --only-show-errors
  $env:COSMOS_DATABASE = 'myag'
  $env:COSMOS_CONTAINER = 'events'
  $env:COSMOS_ARCHIVE_CONTAINER = 'archive'
  $env:COSMOS_ACTIONS_CONTAINER = 'actions'
  $env:COSMOS_SPAM_CONTAINER = 'spam'
  $env:COSMOS_CONFIG_CONTAINER = 'config'
  $env:PORT = $Port

  $env:FUNCTION_URL = $null
  $env:FUNCTION_KEY = $null
  if (-not $ReadOnly) {
    $env:FUNCTION_URL = "https://$FunctionAppName.azurewebsites.net"
    $env:FUNCTION_KEY = Invoke-Tool az functionapp keys list --resource-group $ResourceGroupName `
      --name $FunctionAppName --query functionKeys.default --output tsv --only-show-errors
  }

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
