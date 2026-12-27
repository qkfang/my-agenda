#Requires -Version 7
<#
.SYNOPSIS
Adds a Gmail mailbox and signs in to it.

.DESCRIPTION
All Gmail mailboxes share one OAuth client of type "Desktop app", created by you in
the Google Cloud Console. Pass its ID in -ClientId for the first mailbox; later ones
reuse it. Each sign-in asks for the client secret.

.PARAMETER Name
Short mailbox name, for example "gmail".

.EXAMPLE
.\script\register-gmail.ps1 -Name gmail -ClientId 123-abc.apps.googleusercontent.com

.EXAMPLE
.\script\register-gmail.ps1 -Name gmail2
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

$ClientId = Resolve-ClientId $Name 'gmail' $ClientId
if (-not $ClientId) {
  throw "The first Gmail mailbox needs -ClientId: create a 'Desktop app' OAuth client named sp-my-agenda-gmail in the Google Cloud Console."
}
Add-Mailbox $Name 'gmail' $ClientId -SkipConnect:$SkipConnect
