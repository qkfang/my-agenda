#Requires -Version 7
<#
.SYNOPSIS
Moves the mailbox sign-ins from the mail-auth blob container into Key Vault.

.DESCRIPTION
Run once, after deploy.ps1 and publish-func.ps1. Each <name>.json becomes the secret
mail-auth-<name>, and the blob is deleted once the secret is saved. An existing secret
is newer than its blob, so it is kept. Runs against the currently selected Azure CLI
subscription.
#>
[CmdletBinding()]
param(
  [string] $ResourceGroupName = 'rg-my-agenda',
  [string] $StorageAccountName = 'stmyag',
  [string] $KeyVaultName = 'kv-myag'
)

$ErrorActionPreference = 'Stop'

function Invoke-Az {
  $output = az @args --only-show-errors
  if ($LASTEXITCODE -ne 0) { throw "Azure CLI failed: az $($args[0..2] -join ' ')" }
  $output
}

# The old Function App code reads only the blobs, so they must not be removed under it.
$vaultSetting = Invoke-Az functionapp config appsettings list --resource-group $ResourceGroupName `
  --name func-myag --query "[?name=='MAIL_KEY_VAULT_URL'].value" --output tsv
if ("$vaultSetting" -notlike "https://$KeyVaultName.*") {
  throw "The Function App does not use $KeyVaultName yet; run deploy\deploy.ps1 first."
}

$container = '--account-name', $StorageAccountName, '--container-name', 'mail-auth', '--auth-mode', 'login'
$blobs = @(Invoke-Az storage blob list @container --query '[].name' --output tsv)
$secrets = @(Invoke-Az keyvault secret list --vault-name $KeyVaultName --query '[].name' --output tsv)

foreach ($blob in $blobs | Where-Object { $_ -like '*.json' }) {
  $secret = "mail-auth-$($blob -replace '\.json$')"
  if ($secrets -contains $secret) {
    Write-Host "$secret already exists."
  }
  else {
    # A file keeps the tokens off the command line.
    $file = New-TemporaryFile
    try {
      Invoke-Az storage blob download @container --name $blob --file $file.FullName --no-progress --output none
      # Without "--output none", Azure CLI prints the secret.
      Invoke-Az keyvault secret set --vault-name $KeyVaultName --name $secret --file $file.FullName `
        --encoding utf-8 --output none
    }
    finally { Remove-Item $file }
    Write-Host "Saved $secret."
  }
  Invoke-Az storage blob delete @container --name $blob --output none
  Write-Host "Deleted mail-auth/$blob."
}
