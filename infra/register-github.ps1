#Requires -Version 7
<#
.SYNOPSIS
Creates the service principal the GitHub Actions workflows sign in with, and prints
the repository secrets to add.

.DESCRIPTION
Creates the Entra app registration sp-github-01 and its service principal, with a
client secret valid for one year. It assigns no roles: give the service principal
Contributor and Role Based Access Control Administrator on the resource group
yourself. The second role is needed because main.bicep creates role assignments.
To deploy the email agent, it also needs Foundry Project Manager on the Foundry
project.

Running it again replaces the client secret, so update AZURE_CREDENTIALS afterwards.
#>
[CmdletBinding()]
param(
  [string] $Repository = 'qkfang/my-agenda',
  [string] $ResourceGroupName = 'rg-my-agenda'
)

$ErrorActionPreference = 'Stop'
$displayName = 'sp-github-01'

function Invoke-Az {
  $output = az @args --only-show-errors
  if ($LASTEXITCODE -ne 0) { throw "Azure CLI failed: az $($args[0..2] -join ' ')" }
  $output
}

$account = Invoke-Az account show --output json | Out-String | ConvertFrom-Json

$apps = @(Invoke-Az ad app list --display-name $displayName --output json | Out-String | ConvertFrom-Json |
    Where-Object displayName -eq $displayName)
if ($apps.Count -gt 1) { throw "More than one app registration is named '$displayName'." }
$clientId = $apps ? $apps[0].appId : (Invoke-Az ad app create --display-name $displayName `
    --sign-in-audience AzureADMyOrg --query appId --output tsv)

$principalId = Invoke-Az ad sp list --filter "appId eq '$clientId'" --query '[].id' --output tsv
if (-not $principalId) { $principalId = Invoke-Az ad sp create --id $clientId --query id --output tsv }

$userId = Invoke-Az ad signed-in-user show --query id --output tsv
$credentials = [ordered]@{
  clientId       = $clientId
  clientSecret   = Invoke-Az ad app credential reset --id $clientId --display-name github-actions `
    --query password --output tsv
  tenantId       = $account.tenantId
  subscriptionId = $account.id
}

Write-Host "Add these to the dev environment under https://github.com/$Repository/settings/environments"
Write-Host "`nAZURE_CREDENTIALS`n$($credentials | ConvertTo-Json -Compress)"
Write-Host "`nCONNECT_USER_OBJECT_ID`n$userId"
Write-Host "`nNo roles were assigned. Give $displayName (object ID $principalId) Contributor and Role Based Access Control Administrator on $ResourceGroupName."
Write-Host "For the email agent, also give it Foundry Project Manager on the Foundry project, and add the secret COPILOT_GITHUB_TOKEN."
