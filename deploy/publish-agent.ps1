#Requires -Version 7
<#
.SYNOPSIS
Deploys src/email-agent, src/assistant-agent and src/junk-agent to the Foundry
project as hosted agents, or the ones named by -Agent.

.DESCRIPTION
Stores the GitHub Copilot token and each agent's Function App key in project
connections, deploys the agents in azure.yaml and lets them read Cosmos DB. Runs
against the currently selected Azure CLI subscription. Create the Azure resources
with deploy.ps1 and publish the Function App first.

Needs the Azure Developer CLI, signed in with "azd auth login", with the
azure.ai.agents and azure.ai.connections extensions. Your account needs the
Foundry Project Manager role on the project.

The GitHub token is read from the copilot-github-token secret in Key Vault, unless
$env:COPILOT_GITHUB_TOKEN holds one. $env:GITHUB_COPILOT_MODEL can pick a Copilot
model.
#>
[CmdletBinding()]
param(
  [ValidateSet('email-agent', 'assistant-agent', 'junk-agent')]
  [string[]] $Agent = @('email-agent', 'assistant-agent', 'junk-agent'),
  [string] $ResourceGroupName = 'rg-my-agenda',
  [string] $FoundryAccountName = 'foundry-myag',
  [string] $ProjectName = 'proj-myag',
  [string] $CosmosAccountName = 'cosmos-myag',
  [string] $KeyVaultName = 'kv-myag',
  [string] $FunctionAppName = 'func-myag'
)

$ErrorActionPreference = 'Stop'
$environment = 'dev'
$secretName = 'copilot-github-token'
# Each agent's connection, and the one function whose key it holds.
$access = @{
  # That function's own key cannot pull mail or approve queued changes.
  'email-agent'     = @{ Connection = 'mail-service'; Function = 'mailActions'; Setting = 'FUNCTION_KEY' }
  # The assistant's key can only propose changes, for the user to approve.
  'assistant-agent' = @{ Connection = 'proposal-service'; Function = 'mailProposals'; Setting = 'PROPOSALS_KEY' }
  # The junk agent's key can only label junk.
  'junk-agent'      = @{ Connection = 'junk-service'; Function = 'mailJunkLabels'; Setting = 'JUNK_KEY' }
}

$token = $env:COPILOT_GITHUB_TOKEN
if (-not $token) {
  $token = az keyvault secret show --vault-name $KeyVaultName --name $secretName `
    --query value --output tsv --only-show-errors
  if ($LASTEXITCODE -ne 0 -or -not $token) {
    throw "Could not read the $secretName secret from $KeyVaultName. Add a GitHub token with the Copilot Requests permission to it."
  }
}
# GitHub only masks its own secrets in the log, so a token from Key Vault is registered here.
if ($env:GITHUB_ACTIONS) { Write-Host "::add-mask::$token" }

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

$functionHost = Invoke-Tool az functionapp show --resource-group $ResourceGroupName --name $FunctionAppName `
  --query properties.defaultHostName --output tsv --only-show-errors
$settings = [ordered]@{
  AZURE_SUBSCRIPTION_ID     = $account.id
  AZURE_TENANT_ID           = $account.tenantId
  AZURE_LOCATION            = $project.location
  AZURE_AI_PROJECT_ID       = $project.id
  AZURE_AI_PROJECT_ENDPOINT = $endpoint
  FOUNDRY_PROJECT_ENDPOINT  = $endpoint
  COSMOS_ENDPOINT           = Invoke-Tool az cosmosdb show --resource-group $ResourceGroupName `
    --name $CosmosAccountName --query documentEndpoint --output tsv --only-show-errors
  COPILOT_GITHUB_TOKEN      = $token
  FUNCTION_URL              = "https://$functionHost"
}
foreach ($each in $Agent) {
  $key = Invoke-Tool az functionapp function keys list --resource-group $ResourceGroupName `
    --name $FunctionAppName --function-name $access[$each].Function --query default --output tsv --only-show-errors
  if ($env:GITHUB_ACTIONS) { Write-Host "::add-mask::$key" }
  $settings[$access[$each].Setting] = $key
}
if ($env:GITHUB_COPILOT_MODEL) { $settings.GITHUB_COPILOT_MODEL = $env:GITHUB_COPILOT_MODEL }

Push-Location (Join-Path $PSScriptRoot '..')
try {
  if (-not (Test-Path ".azure\$environment")) { Invoke-Tool azd env new $environment --no-prompt }
  foreach ($name in $settings.Keys) {
    Invoke-Tool azd env set $name $settings[$name] --environment $environment
  }

  # The connections hold the secrets, so they go first.
  Invoke-Tool azd deploy github-copilot --environment $environment --no-prompt
  foreach ($each in $Agent) {
    Invoke-Tool azd deploy $access[$each].Connection --environment $environment --no-prompt
    Invoke-Tool azd deploy $each --environment $environment --no-prompt
  }
}
finally { Pop-Location }

foreach ($each in $Agent) {
  & (Join-Path $PSScriptRoot '..\script\register-email-agent.ps1') -ProjectEndpoint $endpoint -AgentName $each `
    -ResourceGroupName $ResourceGroupName -CosmosAccountName $CosmosAccountName
}
