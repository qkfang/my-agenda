#Requires -Version 7.2
<#
.SYNOPSIS
Connects your own Telegram bot, to chat with the assistant and get notifications.

.DESCRIPTION
First create a bot: in Telegram, message @BotFather, send /newbot and copy the token it gives.
Publish the Function App too. The script then asks for that token without showing it, finds your
chat with the bot, saves both in the Key Vault secret "telegram", which the Function App reads,
and has Telegram send your messages to the Function App.

Run it against the currently selected Azure CLI subscription.

.PARAMETER TimeZone
Your IANA time zone, such as Australia/Sydney, for the assistant. By default, this computer's.

.PARAMETER Off
Disconnects the bot.

.EXAMPLE
.\script\register-telegram.ps1
#>
[CmdletBinding()]
param(
  [string] $ResourceGroupName = 'rg-my-agenda',
  [string] $FunctionAppName = 'func-myag',
  [string] $AppUrl = 'https://web-myag.azurewebsites.net',
  [string] $TimeZone,
  [switch] $Off
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'mailbox-common.ps1')

# Fails here, before asking anything, if deploy\deploy.ps1 has not created the vault.
Invoke-Az keyvault show --resource-group $ResourceGroupName --name kv-myag --query name --output tsv | Out-Null

function Save-Settings([hashtable] $Settings) {
  # Passed as a file, so the token is not on a command line.
  $file = New-TemporaryFile
  try {
    ConvertTo-Json $Settings -Compress | Set-Content $file -NoNewline
    Invoke-Az keyvault secret set --vault-name kv-myag --name telegram --file $file `
      --content-type application/json --output none
  }
  finally { Remove-Item $file }
}

function Invoke-Telegram([string] $Method, [hashtable] $Body = @{}) {
  try {
    (Invoke-RestMethod "https://api.telegram.org/bot$token/$Method" -Method Post `
        -ContentType 'application/json; charset=utf-8' -Body (ConvertTo-Json $Body -Depth 5)).result
  }
  # The original error can quote the address, which holds the token.
  catch { throw "Telegram $Method failed (HTTP $($_.Exception.Response.StatusCode.value__))." }
}

if ($Off) {
  # There is no secret when the bot was never connected.
  $saved = az keyvault secret show --vault-name kv-myag --name telegram --query value --output tsv 2>$null
  $token = if ($saved) { ($saved | ConvertFrom-Json).token }
  if ($token) { Invoke-Telegram deleteWebhook | Out-Null }
  Save-Settings @{}
  Write-Host 'Telegram is disconnected.'
  return
}

if (-not $TimeZone) {
  $TimeZone = (Get-TimeZone).Id
  $iana = $null
  if ([TimeZoneInfo]::TryConvertWindowsIdToIanaId($TimeZone, [ref] $iana)) { $TimeZone = $iana }
}

$key = az functionapp function keys list --resource-group $ResourceGroupName --name $FunctionAppName `
  --function-name telegramWebhook --query default --output tsv --only-show-errors
if ($LASTEXITCODE -ne 0) {
  throw "Could not read the telegramWebhook key. Publish the Function App first: .\deploy\publish-func.ps1"
}
$hostName = Invoke-Az functionapp show --resource-group $ResourceGroupName --name $FunctionAppName `
  --query properties.defaultHostName --output tsv

$token = "$(Read-Host 'Bot token from @BotFather' -MaskInput)".Trim()
if (-not $token) { throw 'No token was entered.' }

$bot = Invoke-Telegram getMe
# Telegram does not list a bot's messages while it sends them to a webhook.
Invoke-Telegram deleteWebhook | Out-Null
Read-Host "On your phone, open https://t.me/$($bot.username), tap Start or send any message, then press Enter here" |
  Out-Null

$chat = @(Invoke-Telegram getUpdates).message.chat | Where-Object type -eq 'private' | Select-Object -Last 1
if (-not $chat) { throw "The bot has no message yet. Send it any message, then run this script again." }
# Anyone who finds the bot can message it, so check that the chat is yours.
$who = "$($chat.first_name) $($chat.last_name)".Trim() + $(if ($chat.username) { " (@$($chat.username))" })
if ((Read-Host "Connect the chat with ${who}? [y/N]") -ne 'y') { throw 'Nothing was saved.' }

$secret = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
Save-Settings @{
  token = $token; chatId = $chat.id; appUrl = $AppUrl.TrimEnd('/'); timeZone = $TimeZone; webhookSecret = $secret
}
Invoke-Telegram setWebhook @{
  url                  = "https://$hostName/api/telegram?code=$([Uri]::EscapeDataString($key))"
  secret_token         = $secret
  allowed_updates      = @('message')
  # One at a time, so messages arrive in order.
  max_connections      = 1
  drop_pending_updates = $true
} | Out-Null
Invoke-Telegram sendMessage @{
  chat_id = $chat.id; text = 'My Agenda is connected. Ask me about your email and calendar.'
} | Out-Null
Write-Host "Connected, with the time zone $TimeZone. Send your bot a question."
