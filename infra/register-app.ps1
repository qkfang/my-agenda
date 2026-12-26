#Requires -Version 7
<#
.SYNOPSIS
Adds a mailbox: registers its app, lists it in src/func/data/accounts.json and signs in.

.DESCRIPTION
Microsoft mailboxes get an app registration named sp-my-agenda-<Name>, without a
secret, in the tenant of your "az login" account. Running the script again reuses it.

Gmail mailboxes need an OAuth client of type "Desktop app", created by you in the
Google Cloud Console. Pass its ID in -ClientId; the sign-in asks for its secret.

.PARAMETER Name
Short mailbox name, for example "hotmail" or "work".

.PARAMETER Provider
outlook (personal Microsoft account), microsoft365 (work or school) or gmail.

.EXAMPLE
.\infra\register-app.ps1 -Name hotmail

.EXAMPLE
.\infra\register-app.ps1 -Name work -Provider microsoft365

.EXAMPLE
.\infra\register-app.ps1 -Name gmail -Provider gmail -ClientId 123-abc.apps.googleusercontent.com
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidatePattern('^[a-z0-9-]{1,40}$', Options = 'None')][string] $Name,
  [ValidateSet('outlook', 'microsoft365', 'gmail')][string] $Provider = 'outlook',
  [string] $ClientId,
  [string] $ResourceGroupName = 'rg-my-agenda',
  [switch] $SkipConnect
)

$ErrorActionPreference = 'Stop'
$func = Join-Path $PSScriptRoot '..\src\func'
$accountsFile = Join-Path $func 'data\accounts.json'

function Invoke-Az {
  $output = az @args --only-show-errors
  if ($LASTEXITCODE -ne 0) { throw "Azure CLI failed: az $($args[0..2] -join ' ')" }
  $output
}

$accounts = @()
if (Test-Path $accountsFile) { $accounts = @((Get-Content $accountsFile -Raw | ConvertFrom-Json).accounts) }
$existing = $accounts | Where-Object name -ceq $Name
if ($existing -and $existing.provider -ne $Provider) {
  throw "Mailbox '$Name' is already listed as $($existing.provider)."
}
if (-not $ClientId) { $ClientId = $existing.clientId }

if ($Provider -eq 'gmail') {
  if (-not $ClientId) {
    throw "Gmail needs -ClientId: create a 'Desktop app' OAuth client named sp-my-agenda-$Name in the Google Cloud Console."
  }
}
elseif (-not $ClientId) {
  $displayName = "sp-my-agenda-$Name"
  $audience = $Provider -eq 'outlook' ? 'PersonalMicrosoftAccount' : 'AzureADMultipleOrgs'
  $apps = @(Invoke-Az ad app list --display-name $displayName --output json | Out-String | ConvertFrom-Json |
      Where-Object displayName -eq $displayName)
  if ($apps.Count -gt 1) { throw "More than one app registration is named '$displayName'." }
  if ($apps) {
    if ($apps[0].signInAudience -ne $audience) {
      throw "'$displayName' exists with audience $($apps[0].signInAudience); $Provider needs $audience."
    }
    $ClientId = $apps[0].appId
  }
  else {
    $ClientId = Invoke-Az ad app create --display-name $displayName `
      --sign-in-audience $audience --requested-access-token-version 2 `
      --public-client-redirect-uris http://localhost --query appId --output tsv

    # Microsoft Graph delegated permissions: Mail.Read and Calendars.Read
    Invoke-Az ad app permission add --id $ClientId --api 00000003-0000-0000-c000-000000000000 `
      --api-permissions 570282fd-fa5c-430d-a7fd-fc8dc98a9dca=Scope 465a38f9-76ea-45b9-9f34-9e8b0d4b0b42=Scope | Out-Null
  }
}

$entry = [ordered]@{ name = $Name; provider = $Provider; clientId = $ClientId }
$accounts = @($accounts | Where-Object name -cne $Name) + $entry
New-Item -ItemType Directory -Path (Split-Path $accountsFile) -Force | Out-Null
[ordered]@{ accounts = $accounts } | ConvertTo-Json -Depth 4 | Set-Content $accountsFile
Write-Host "Mailbox '$Name' ($Provider) is listed in src/func/data/accounts.json."

if (-not $SkipConnect) {
  $storage = @(Invoke-Az storage account list --resource-group $ResourceGroupName --query '[].name' --output tsv)
  if ($storage.Count -ne 1) { throw "Expected one storage account in $ResourceGroupName; run deploy\deploy.ps1 first." }

  # npm.ps1 drops the "--" that passes the mailbox name through to the script.
  $npm = @(Get-Command npm -CommandType Application)[0].Source
  $previous = $env:AzureWebJobsStorage__accountName, $env:AzureWebJobsStorage
  Push-Location $func
  try {
    $env:AzureWebJobsStorage__accountName = $storage[0]
    $env:AzureWebJobsStorage = $null
    if (-not (Test-Path node_modules)) {
      & $npm ci
      if ($LASTEXITCODE -ne 0) { throw 'npm ci failed.' }
    }
    & $npm run connect '--' $Name
    if ($LASTEXITCODE -ne 0) { throw "Sign-in for '$Name' failed." }
  }
  finally {
    $env:AzureWebJobsStorage__accountName, $env:AzureWebJobsStorage = $previous
    Pop-Location
  }
}

Write-Host 'Run .\deploy\publish-func.ps1 so the Function App pulls this mailbox.'
