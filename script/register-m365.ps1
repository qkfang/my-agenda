#Requires -Version 7
<#
.SYNOPSIS
Adds a Microsoft 365 work or school mailbox and signs in to it.

.DESCRIPTION
All these mailboxes share one multi-tenant app registration, without a secret, in the
tenant of your "az login" account. The first mailbox creates sp-my-agenda-microsoft365.

.PARAMETER Name
Short mailbox name, for example "work".

.EXAMPLE
.\script\register-m365.ps1 -Name work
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

$ClientId = Resolve-ClientId $Name 'microsoft365' $ClientId
if (-not $ClientId) { $ClientId = Get-MicrosoftAppId 'sp-my-agenda-microsoft365' 'AzureADMultipleOrgs' }
Add-Mailbox $Name 'microsoft365' $ClientId -SkipConnect:$SkipConnect
