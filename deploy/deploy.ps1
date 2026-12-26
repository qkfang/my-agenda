<#
.SYNOPSIS
Deploys infra/main.bicep with infra/main.bicepparam.

.DESCRIPTION
Runs against the currently selected Azure CLI subscription and lists each
resource's status while the deployment runs.

.PARAMETER ConnectUserObjectId
Entra object ID of the person who may use the web app. When omitted, it is whoever
deploys. A service principal, such as the GitHub Actions one, instead keeps the user
the web app already allows.
#>
[CmdletBinding()]
param(
  [string] $ResourceGroupName = 'rg-my-agenda',
  [string] $ConnectUserObjectId
)

$ErrorActionPreference = 'Stop'
$templateFile = Join-Path $PSScriptRoot '..\infra\main.bicep'
$parameterFile = Join-Path $PSScriptRoot '..\infra\main.bicepparam'

function Invoke-Az {
  $output = az @args --only-show-errors
  if ($LASTEXITCODE -ne 0) { throw "Azure CLI failed: az $($args[0..2] -join ' ')" }
  $output
}

function Write-Log([string] $Message) {
  Write-Host "$(Get-Date -Format 'HH:mm:ss')  $Message"
}

# A pipeline must not make itself the web app's user.
if (-not $ConnectUserObjectId -and (Invoke-Az account show --query user.type --output tsv) -eq 'servicePrincipal') {
  Write-Log "Keeping the web app's current user"
  $ConnectUserObjectId = Invoke-Az webapp config appsettings list --resource-group $ResourceGroupName `
    --name web-myag --query "[?name=='ALLOWED_USER_ID'].value" --output tsv
  if (-not $ConnectUserObjectId) { throw 'web-myag allows no user yet. Pass -ConnectUserObjectId.' }
}

Write-Log 'Compiling Bicep'
$build = Invoke-Az bicep build-params --file $parameterFile --stdout | Out-String | ConvertFrom-Json
$parameters = ($build.parametersJson | ConvertFrom-Json).parameters

if ((Invoke-Az group exists --name $ResourceGroupName) -ne 'true') {
  Write-Log "Creating resource group $ResourceGroupName"
  Invoke-Az group create --name $ResourceGroupName --location $parameters.location.value --output none
}

$deployment = "main-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
$target = '--resource-group', $ResourceGroupName, '--name', $deployment

$overrides = @()
if ($ConnectUserObjectId) { $overrides = '--parameters', "connectUserObjectId=$ConnectUserObjectId" }

Write-Log "Starting deployment $deployment in $ResourceGroupName"
Invoke-Az deployment group create @target `
  --template-file $templateFile --parameters $parameterFile @overrides --no-wait --output none

$reported = @{}
do {
  Start-Sleep -Seconds 5
  # Read the state before the operations, so the last pass lists every final status.
  $state = Invoke-Az deployment group show @target --query properties.provisioningState --output tsv
  $operations = Invoke-Az deployment operation group list @target `
    --query '[].{ resource: properties.targetResource, state: properties.provisioningState, error: properties.statusMessage }' `
    --output json | Out-String | ConvertFrom-Json

  foreach ($operation in $operations | Where-Object resource) {
    $id = $operation.resource.id
    if ($reported[$id] -eq $operation.state) { continue }
    $reported[$id] = $operation.state
    Write-Log ('{0,-10} {1}  {2}' -f $operation.state, $operation.resource.resourceType, $operation.resource.resourceName)
    if ($operation.state -eq 'Failed') { Write-Log ($operation.error | ConvertTo-Json -Depth 10) }
  }
} while ($state -in 'Accepted', 'Running')

if ($state -ne 'Succeeded') {
  Write-Log (Invoke-Az deployment group show @target --query properties.error --output json | Out-String)
  throw "Deployment $deployment ended with state $state."
}
Write-Log 'Deployment succeeded'

$outputs = Invoke-Az deployment group show @target --query properties.outputs --output json |
  Out-String | ConvertFrom-Json

[pscustomobject]@{
  webAppName = $outputs.webAppName.value
  functionAppName = $outputs.functionAppName.value
  storageAccountName = $outputs.storageAccountName.value
}
