<#
.SYNOPSIS
Creates the Entra app registration used to sign in to Hotmail, and returns its client ID.

.DESCRIPTION
The registration lives in the tenant of your "az login" account, accepts personal
Microsoft accounts only, and has no secret. Running it again returns the existing one.
#>
[CmdletBinding()]
param([string] $DisplayName = 'my-agenda-hotmail')

$ErrorActionPreference = 'Stop'

function Invoke-Az {
  $output = az @args --only-show-errors
  if ($LASTEXITCODE -ne 0) { throw "Azure CLI failed: az $($args[0..2] -join ' ')" }
  $output
}

$existing = @(Invoke-Az ad app list --display-name $DisplayName --output json | Out-String | ConvertFrom-Json) |
  Where-Object displayName -eq $DisplayName
if (@($existing).Count -gt 1) { throw "More than one app registration is named '$DisplayName'." }
if ($existing) { return $existing.appId }

$clientId = Invoke-Az ad app create --display-name $DisplayName `
  --sign-in-audience PersonalMicrosoftAccount --requested-access-token-version 2 `
  --public-client-redirect-uris http://localhost --query appId --output tsv

# Microsoft Graph delegated permissions: Mail.Read and Calendars.Read
Invoke-Az ad app permission add --id $clientId --api 00000003-0000-0000-c000-000000000000 `
  --api-permissions 570282fd-fa5c-430d-a7fd-fc8dc98a9dca=Scope 465a38f9-76ea-45b9-9f34-9e8b0d4b0b42=Scope | Out-Null

$clientId
