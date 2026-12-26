#Requires -Version 7
<#
.SYNOPSIS
Builds src/web and publishes it to the web app.

.DESCRIPTION
Runs against the currently selected Azure CLI subscription. Create the Azure
resources with deploy.ps1 first.
#>
[CmdletBinding()]
param(
  [string] $ResourceGroupName = 'rg-my-agenda',
  [string] $WebAppName = 'web-myag'
)

$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot '..\src\web'

function Invoke-Tool([string] $Name) {
  & $Name @args
  if ($LASTEXITCODE -ne 0) { throw "Command failed: $Name $($args[0..2] -join ' ')" }
}

# Build a copy, so the development node_modules in src/web stays as it is.
$work = Join-Path ([IO.Path]::GetTempPath()) "my-agenda-$([guid]::NewGuid())"
$app = Join-Path $work 'app'
$package = Join-Path $work 'app.zip'
try {
  New-Item -ItemType Directory -Path $app | Out-Null
  foreach ($item in 'src', 'public', 'package.json', 'package-lock.json', 'tsconfig.json') {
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

  Invoke-Tool az webapp deploy --resource-group $ResourceGroupName --name $WebAppName `
    --src-path $package --type zip --only-show-errors --output none

  Write-Host "Published to https://$WebAppName.azurewebsites.net"
}
finally {
  if (Test-Path $work) { Remove-Item $work -Recurse -Force }
}
