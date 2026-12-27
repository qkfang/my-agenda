# Shared by the register-<type>.ps1 scripts, which dot-source this file.

$func = Join-Path $PSScriptRoot '..\src\func'

function Invoke-Az {
  $output = az @args --only-show-errors
  if ($LASTEXITCODE -ne 0) { throw "Azure CLI failed: az $($args[0..2] -join ' ')" }
  $output
}

# Builds src/func and finds the deployed Cosmos DB and Key Vault, which its scripts use.
function Initialize-Func([string] $ResourceGroupName) {
  # Fails here if deploy\deploy.ps1 has not created them.
  $script:funcSettings = @{
    COSMOS_ENDPOINT         = Invoke-Az cosmosdb show --resource-group $ResourceGroupName --name cosmos-myag `
      --query documentEndpoint --output tsv
    COSMOS_DATABASE         = 'myag'
    COSMOS_CONFIG_CONTAINER = 'config'
    MAIL_KEY_VAULT_URL      = Invoke-Az keyvault show --resource-group $ResourceGroupName --name kv-myag `
      --query properties.vaultUri --output tsv
  }

  # npm.ps1 loses the arguments when called through a variable.
  $npm = @(Get-Command npm -CommandType Application)[0].Source
  Push-Location $func
  try {
    if (-not (Test-Path node_modules)) {
      & $npm ci | Out-Host
      if ($LASTEXITCODE -ne 0) { throw 'npm ci failed.' }
    }
    & $npm run build | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'npm run build failed.' }
  }
  finally { Pop-Location }
}

# Runs one of the built src/func scripts, such as "connect".
function Invoke-Func([string] $Script) {
  $previous = @{}
  Push-Location $func
  try {
    foreach ($key in $funcSettings.Keys) {
      $previous[$key] = [Environment]::GetEnvironmentVariable($key)
      [Environment]::SetEnvironmentVariable($key, $funcSettings[$key])
    }
    node "dist/$Script.js" @args
    if ($LASTEXITCODE -ne 0) { throw "src/func/dist/$Script.js failed." }
  }
  finally {
    foreach ($key in $previous.Keys) { [Environment]::SetEnvironmentVariable($key, $previous[$key]) }
    Pop-Location
  }
}

function Get-Mailboxes {
  Invoke-Func register | ConvertFrom-Json
}

# The given client ID, else the mailbox's own, else the one other mailboxes of this type use.
function Resolve-ClientId([string] $Name, [string] $Provider, [string] $ClientId) {
  $accounts = @(Get-Mailboxes)
  $existing = $accounts | Where-Object name -ceq $Name
  if ($existing -and $existing.provider -ne $Provider) {
    throw "Mailbox '$Name' is already saved as $($existing.provider)."
  }
  if ($ClientId) { return $ClientId }
  if ($existing) { return $existing.clientId }
  # A Gmail mailbox added on the Control plane (it has an address) uses the web client, not this script's.
  ($accounts | Where-Object { $_.provider -eq $Provider -and ($Provider -ne 'gmail' -or -not $_.address) } |
      Select-Object -First 1).clientId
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
    'Tasks.ReadWrite'     = '2219042f-cab5-40cc-b0d2-16b1540b4c5f'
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

# Saves the mailbox in Cosmos DB and, unless skipped, signs in to it.
function Add-Mailbox([string] $Name, [string] $Provider, [string] $ClientId, [switch] $SkipConnect) {
  Invoke-Func register $Name $Provider $ClientId | Out-Null
  Write-Host "Mailbox '$Name' ($Provider) is saved in the Cosmos DB config container."
  if (-not $SkipConnect) { Invoke-Func connect $Name }
}
