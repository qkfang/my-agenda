#Requires -Version 7.1
<#
.SYNOPSIS
Saves the MCP key in your MYAG_MCP_KEY user environment variable (Windows).

.DESCRIPTION
.vscode/mcp.json sends the variable as the key of the my-agenda MCP server. Without
-Key, the script asks for the key without showing it. Get the key with:

  az functionapp keys list -g rg-my-agenda -n func-myag --query systemKeys.mcp_extension -o tsv

VS Code reads environment variables when it starts, so close every VS Code window
and open it again afterwards.

.EXAMPLE
.\script\set-mcp-key.ps1
#>
[CmdletBinding()]
param(
  [string] $Key
)

$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'On this system, export MYAG_MCP_KEY in your shell profile instead.' }

if (-not $Key) { $Key = Read-Host 'MCP key' -MaskInput }
$Key = "$Key".Trim()
if (-not $Key) { throw 'No key was entered.' }

[Environment]::SetEnvironmentVariable('MYAG_MCP_KEY', $Key, 'User')
$env:MYAG_MCP_KEY = $Key
Write-Host 'Saved MYAG_MCP_KEY. Close every VS Code window, then open VS Code again.'
