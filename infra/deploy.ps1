<#
.SYNOPSIS
Deploys main.bicep with main.bicepparam.

.DESCRIPTION
Runs against the currently selected Azure CLI subscription.
#>
[CmdletBinding()]
param([string] $ResourceGroupName = 'rg-my-agenda')

$ErrorActionPreference = 'Stop'
$templateFile = Join-Path $PSScriptRoot 'main.bicep'
$parameterFile = Join-Path $PSScriptRoot 'main.bicepparam'

function Invoke-Az {
  $output = az @args --only-show-errors
  if ($LASTEXITCODE -ne 0) { throw "Azure CLI failed: az $($args[0..2] -join ' ')" }
  $output
}

$build = Invoke-Az bicep build-params --file $parameterFile --stdout | Out-String | ConvertFrom-Json
$parameters = ($build.parametersJson | ConvertFrom-Json).parameters

if ((Invoke-Az group exists --name $ResourceGroupName) -ne 'true') {
  Invoke-Az group create --name $ResourceGroupName --location $parameters.location.value --output none
}

$outputs = Invoke-Az deployment group create --resource-group $ResourceGroupName `
  --template-file $templateFile --parameters $parameterFile `
  --query properties.outputs --output json | Out-String | ConvertFrom-Json

[pscustomobject]@{
  clientId = $parameters.hotmailClientId.value
  functionAppName = $outputs.functionAppName.value
  storageAccountName = $outputs.storageAccountName.value
}
