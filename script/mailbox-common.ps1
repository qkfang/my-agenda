# Shared by the register-<type>.ps1 scripts, which dot-source this file.

$func = Join-Path $PSScriptRoot '..\src\func'
$accountsFile = Join-Path $func 'data\accounts.json'

function Invoke-Az {
  $output = az @args --only-show-errors
  if ($LASTEXITCODE -ne 0) { throw "Azure CLI failed: az $($args[0..2] -join ' ')" }
  $output
}

function Get-Mailboxes {
  if (Test-Path $accountsFile) { (Get-Content $accountsFile -Raw | ConvertFrom-Json).accounts }
}

# The given client ID, else the mailbox's own, else the one other mailboxes of this type use.
function Resolve-ClientId([string] $Name, [string] $Provider, [string] $ClientId) {
  $accounts = @(Get-Mailboxes)
  $existing = $accounts | Where-Object name -ceq $Name
  if ($existing -and $existing.provider -ne $Provider) {
    throw "Mailbox '$Name' is already listed as $($existing.provider)."
  }
  if ($ClientId) { return $ClientId }
  if ($existing) { return $existing.clientId }
  ($accounts | Where-Object provider -eq $Provider | Select-Object -First 1).clientId
}

# Finds or creates the app registration, without a secret, that all mailboxes of one type share.
function Get-MicrosoftAppId([string] $DisplayName, [string] $Audience) {
  $apps = @(Invoke-Az ad app list --display-name $DisplayName --output json | Out-String | ConvertFrom-Json |
      Where-Object displayName -eq $DisplayName)
  if ($apps.Count -gt 1) { throw "More than one app registration is named '$DisplayName'." }
  if ($apps) {
    if ($apps[0].signInAudience -ne $Audience) {
      throw "'$DisplayName' exists with audience $($apps[0].signInAudience); it needs $Audience."
    }
    $appId = $apps[0].appId
  }
  else {
    $appId = Invoke-Az ad app create --display-name $DisplayName `
      --sign-in-audience $Audience --requested-access-token-version 2 --query appId --output tsv
  }
  # Where sign-ins return to: the local script and web app, and the hosted Control plane.
  $redirects = 'http://localhost', 'https://web-myag.azurewebsites.net/'

  # Delegated Microsoft Graph permissions. None of them can send mail.
  $permissions = @{
    'Mail.Read'           = '570282fd-fa5c-430d-a7fd-fc8dc98a9dca'
    'Mail.ReadWrite'      = '024d486e-b451-40bb-833d-3e66d98c5c73'
    'Calendars.Read'      = '465a38f9-76ea-45b9-9f34-9e8b0d4b0b42'
    'Calendars.ReadWrite' = '1ec239c2-d7c9-4623-a91a-a9775856bb36'
  }
  $access = @{
    resourceAppId  = '00000003-0000-0000-c000-000000000000'
    resourceAccess = @($permissions.Values | ForEach-Object { @{ id = $_; type = 'Scope' } })
  }
  # Passed as a file, because az.cmd cannot take JSON reliably as an argument.
  $file = New-TemporaryFile
  try {
    ConvertTo-Json @($access) -Depth 4 | Set-Content $file
    Invoke-Az ad app update --id $appId --required-resource-accesses "@$file" `
      --public-client-redirect-uris @redirects | Out-Null
  }
  finally { Remove-Item $file }
  $appId
}

# Lists the mailbox in accounts.json and, unless skipped, signs in to it.
function Add-Mailbox(
  [string] $Name, [string] $Provider, [string] $ClientId, [string] $ResourceGroupName, [switch] $SkipConnect
) {
  $entry = [ordered]@{ name = $Name; provider = $Provider; clientId = $ClientId }
  $accounts = @(Get-Mailboxes | Where-Object name -cne $Name) + $entry
  New-Item -ItemType Directory -Path (Split-Path $accountsFile) -Force | Out-Null
  [ordered]@{ accounts = $accounts } | ConvertTo-Json -Depth 4 | Set-Content $accountsFile
  Write-Host "Mailbox '$Name' ($Provider) is listed in src/func/data/accounts.json."

  if (-not $SkipConnect) {
    # Fails here if deploy\deploy.ps1 has not created the vault.
    $vaultUrl = Invoke-Az keyvault show --resource-group $ResourceGroupName --name kv-myag `
      --query properties.vaultUri --output tsv

    # npm.ps1 drops the "--" that passes the mailbox name through to the script.
    $npm = @(Get-Command npm -CommandType Application)[0].Source
    $previous = $env:MAIL_KEY_VAULT_URL
    Push-Location $func
    try {
      $env:MAIL_KEY_VAULT_URL = $vaultUrl
      if (-not (Test-Path node_modules)) {
        & $npm ci
        if ($LASTEXITCODE -ne 0) { throw 'npm ci failed.' }
      }
      & $npm run connect '--' $Name
      if ($LASTEXITCODE -ne 0) { throw "Sign-in for '$Name' failed." }
    }
    finally {
      $env:MAIL_KEY_VAULT_URL = $previous
      Pop-Location
    }
  }

  Write-Host 'Run .\deploy\publish-func.ps1 so the Function App pulls this mailbox.'
}
