#Requires -Version 7
<#
.SYNOPSIS
Lets a deployed agent read the saved emails and events.

.DESCRIPTION
Gives the agent's own identity the Cosmos DB Built-in Data Reader role on the
database. Run it after the first "azd deploy", against the Azure CLI
subscription that holds the Cosmos DB account.

.EXAMPLE
.\script\register-email-agent.ps1 -ProjectEndpoint https://<account>.services.ai.azure.com/api/projects/<project>
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)]
  [string] $ProjectEndpoint,
  [string] $AgentName = 'email-agent',
  [string] $ResourceGroupName = 'rg-my-agenda',
  [string] $CosmosAccountName = 'cosmos-myag',
  [string] $DatabaseName = 'myag'
)

$ErrorActionPreference = 'Stop'

function Invoke-Az {
  $output = az @args --only-show-errors
  if ($LASTEXITCODE -ne 0) { throw "Azure CLI failed: az $($args[0..2] -join ' ')" }
  $output
}

$principalId = Invoke-Az rest --method get --resource https://ai.azure.com `
  --url "$($ProjectEndpoint.TrimEnd('/'))/agents/$($AgentName)?api-version=v1" `
  --query instance_identity.principal_id --output tsv
if (-not $principalId) { throw "Agent $AgentName has no identity yet. Deploy it first." }

$account = '--account-name', $CosmosAccountName, '--resource-group', $ResourceGroupName
$dataReader = '00000000-0000-0000-0000-000000000001'

$assigned = Invoke-Az cosmosdb sql role assignment list @account `
  --query "[?principalId=='$principalId' && ends_with(roleDefinitionId, '$dataReader')].id" --output tsv
if (-not $assigned) {
  Invoke-Az cosmosdb sql role assignment create @account --role-definition-id $dataReader `
    --principal-id $principalId --scope "/dbs/$DatabaseName" --output none
}

Write-Host "Agent $AgentName ($principalId) can read $CosmosAccountName/$DatabaseName."
