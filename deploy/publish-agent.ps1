#Requires -Version 7
<#
.SYNOPSIS
Deploys src/email-agent to the Foundry project as a hosted agent.

.DESCRIPTION
Stores the GitHub Copilot token in a project connection, deploys the agent in
azure.yaml and lets it read Cosmos DB. Runs against the currently selected Azure
CLI subscription. Create the Azure resources with deploy.ps1 first.

Needs the Azure Developer CLI, signed in with "azd auth login", with the
azure.ai.agents and azure.ai.connections extensions. Your account needs the
Foundry Project Manager role on the project.

$env:COPILOT_GITHUB_TOKEN must hold the GitHub token. $env:GITHUB_COPILOT_MODEL
can pick a Copilot model.
#>
[CmdletBinding()]
param(
  [string] $ResourceGroupName = 'rg-my-agenda',
  [string] $FoundryAccountName = 'foundry-myag',
  [string] $ProjectName = 'proj-myag',
  [string] $CosmosAccountName = 'cosmos-myag'
)

$ErrorActionPreference = 'Stop'
$environment = 'dev'

if (-not $env:COPILOT_GITHUB_TOKEN) {
  throw 'Set $env:COPILOT_GITHUB_TOKEN to a GitHub token with the Copilot Requests permission.'
}

function Invoke-Tool([string] $Name) {
  & $Name @args
  # Only the command is named, because later arguments can hold the token.
  if ($LASTEXITCODE -ne 0) { throw "Command failed: $Name $($args[0..1] -join ' ')" }
}

$account = Invoke-Tool az account show --output json --only-show-errors | Out-String | ConvertFrom-Json
$project = Invoke-Tool az resource show --resource-group $ResourceGroupName `
  --namespace Microsoft.CognitiveServices --parent "accounts/$FoundryAccountName" `
  --resource-type projects --name $ProjectName --output json --only-show-errors |
  Out-String | ConvertFrom-Json
$endpoint = $project.properties.endpoints.'AI Foundry API'

$settings = [ordered]@{
  AZURE_SUBSCRIPTION_ID     = $account.id
  AZURE_TENANT_ID           = $account.tenantId
  AZURE_LOCATION            = $project.location
  AZURE_AI_PROJECT_ID       = $project.id
  AZURE_AI_PROJECT_ENDPOINT = $endpoint
  FOUNDRY_PROJECT_ENDPOINT  = $endpoint
  COSMOS_ENDPOINT           = Invoke-Tool az cosmosdb show --resource-group $ResourceGroupName `
    --name $CosmosAccountName --query documentEndpoint --output tsv --only-show-errors
  COPILOT_GITHUB_TOKEN      = $env:COPILOT_GITHUB_TOKEN
}
if ($env:GITHUB_COPILOT_MODEL) { $settings.GITHUB_COPILOT_MODEL = $env:GITHUB_COPILOT_MODEL }

Push-Location (Join-Path $PSScriptRoot '..')
try {
  if (-not (Test-Path ".azure\$environment")) { Invoke-Tool azd env new $environment --no-prompt }
  foreach ($name in $settings.Keys) {
    Invoke-Tool azd env set $name $settings[$name] --environment $environment
  }

  # The connection holds the token, so it goes first.
  Invoke-Tool azd deploy github-copilot --environment $environment --no-prompt
  Invoke-Tool azd deploy email-agent --environment $environment --no-prompt
}
finally { Pop-Location }

& (Join-Path $PSScriptRoot '..\infra\register-email-agent.ps1') -ProjectEndpoint $endpoint `
  -ResourceGroupName $ResourceGroupName -CosmosAccountName $CosmosAccountName
