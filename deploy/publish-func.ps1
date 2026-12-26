#Requires -Version 7
<#
.SYNOPSIS
Builds src/func and publishes it to the Function App.

.DESCRIPTION
Runs against the currently selected Azure CLI subscription. Create the Azure
resources with deploy.ps1 first.

.PARAMETER FunctionAppName
Can be omitted when the resource group has exactly one Function App.
#>
[CmdletBinding()]
param(
  [string] $ResourceGroupName = 'rg-my-agenda',
  [string] $FunctionAppName
)

$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot '..\src\func'

function Invoke-Tool([string] $Name) {
  & $Name @args
  if ($LASTEXITCODE -ne 0) { throw "Command failed: $Name $($args[0..2] -join ' ')" }
}

if (-not $FunctionAppName) {
  $apps = @(Invoke-Tool az functionapp list --resource-group $ResourceGroupName --query '[].name' --output tsv --only-show-errors)
  if ($apps.Count -ne 1) {
    throw "Found $($apps.Count) Function Apps in $ResourceGroupName. Pass -FunctionAppName."
  }
  $FunctionAppName = $apps[0]
}

# Build a copy, so the development node_modules in src/func stays as it is.
$work = Join-Path ([IO.Path]::GetTempPath()) "my-agenda-$([guid]::NewGuid())"
$app = Join-Path $work 'app'
$package = Join-Path $work 'app.zip'
try {
  New-Item -ItemType Directory -Path $app | Out-Null
  foreach ($item in 'src', 'data', 'host.json', 'package.json', 'package-lock.json', 'tsconfig.json') {
    Copy-Item (Join-Path $source $item) $app -Recurse
  }

  # npm.ps1 loses the arguments when called through a variable.
  $npm = @(Get-Command npm -CommandType Application)[0].Source
  Push-Location $app
  try {
    Invoke-Tool $npm ci
    Invoke-Tool $npm run build
    Invoke-Tool $npm prune --omit=dev
    Remove-Item src, tsconfig.json, package-lock.json -Recurse
  }
  finally { Pop-Location }

  [IO.Compression.ZipFile]::CreateFromDirectory($app, $package)

  Invoke-Tool az functionapp deployment source config-zip --resource-group $ResourceGroupName `
    --name $FunctionAppName --src $package --build-remote false --only-show-errors --output none

  Write-Host "Published to https://$FunctionAppName.azurewebsites.net"
}
finally {
  if (Test-Path $work) { Remove-Item $work -Recurse -Force }
}
