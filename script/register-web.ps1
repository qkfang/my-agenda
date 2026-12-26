#Requires -Version 7
<#
.SYNOPSIS
Creates the Entra app registration that signs you in to the web app, and returns its client ID.

.DESCRIPTION
The registration accepts only accounts in the tenant of your "az login" account and
has no secret. Running it again updates and returns the existing one.
Put the client ID in infra/main.bicepparam as webClientId.
#>
[CmdletBinding()]
param([string] $WebAppName = 'web-myag')

$ErrorActionPreference = 'Stop'
$displayName = 'sp-my-agenda-web'
$redirectUri = "https://$WebAppName.azurewebsites.net/.auth/login/aad/callback"

function Invoke-Az {
  $output = az @args --only-show-errors
  if ($LASTEXITCODE -ne 0) { throw "Azure CLI failed: az $($args[0..2] -join ' ')" }
  $output
}

$apps = @(Invoke-Az ad app list --display-name $displayName --output json | Out-String | ConvertFrom-Json |
    Where-Object displayName -eq $displayName)
if ($apps.Count -gt 1) { throw "More than one app registration is named '$displayName'." }
$clientId = $apps ? $apps[0].appId : (Invoke-Az ad app create --display-name $displayName `
    --sign-in-audience AzureADMyOrg --query appId --output tsv)

# App Service authentication signs in with an ID token, so no client secret is needed.
Invoke-Az ad app update --id $clientId --web-redirect-uris $redirectUri --enable-id-token-issuance true | Out-Null

if (-not (Invoke-Az ad sp list --filter "appId eq '$clientId'" --query '[].id' --output tsv)) {
  Invoke-Az ad sp create --id $clientId --output none
}

$clientId
