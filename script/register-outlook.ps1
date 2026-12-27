#Requires -Version 7
<#
.SYNOPSIS
Adds a personal Outlook / Hotmail mailbox and signs in to it.

.DESCRIPTION
All these mailboxes share one app registration, without a secret, in the tenant of
your "az login" account. The first mailbox creates sp-my-agenda-outlook.

.PARAMETER Name
Short mailbox name, for example "hotmail".

.EXAMPLE
.\script\register-outlook.ps1 -Name hotmail
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidatePattern('^[a-z0-9-][a-z0-9_-]{0,39}$', Options = 'None')][string] $Name,
  [string] $ClientId,
  [string] $ResourceGroupName = 'rg-my-agenda',
  [switch] $SkipConnect
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'mailbox-common.ps1')
Initialize-Func $ResourceGroupName

$ClientId = Resolve-ClientId $Name 'outlook' $ClientId
if (-not $ClientId) { $ClientId = Get-MicrosoftAppId 'sp-my-agenda-outlook' 'PersonalMicrosoftAccount' }
Add-Mailbox $Name 'outlook' $ClientId -SkipConnect:$SkipConnect
