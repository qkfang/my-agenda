@description('Region for all resources.')
param location string

@description('Name of the storage account that holds the app package and the Functions runtime state.')
param storageAccountName string

@description('Blob URL of the container that holds the Function App deployment package.')
param deploymentContainerUrl string

@description('Name of the Cosmos DB account.')
param cosmosAccountName string

@description('Endpoint of the Cosmos DB account.')
param cosmosEndpoint string

@description('Name of the Cosmos DB database.')
param cosmosDatabaseName string

@description('Names of the Cosmos DB containers, keyed by purpose.')
param cosmosContainers object

@description('Name of the Application Insights component.')
param insightsName string

@description('Name of the Key Vault that holds the mailbox sign-ins.')
param keyVaultName string

@description('URI of the Key Vault that holds the mailbox sign-ins.')
param keyVaultUri string

@description('Name of the Foundry account.')
param foundryAccountName string

@description('Name of the Foundry project that hosts the agents.')
param foundryProjectName string

@description('Endpoint of the Foundry project. The hosted agents are reached through it.')
param foundryProjectEndpoint string

var appStorageRoles = {
  blobDataOwner: 'b7e6dc6d-f1e8-4753-8033-0f276bb0955b'
  queueDataContributor: '974c5e8b-45b9-4653-ba55-5f855dd0fb88'
  tableDataContributor: '0a9a7e1f-b9d0-4cc4-a60d-0319b160aaa3'
}
var keyVaultSecretsOfficer = 'b86a8fe4-44ce-4948-aee5-eccb2c155cd7'
// The web app's Assistant tab and "Process with agent" buttons reach the agents through the Function App.
var foundryAgentConsumer = 'eed3b665-ab3a-47b6-8f48-c9382fb1dad6'

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' existing = {
  name: storageAccountName
}

resource cosmos 'Microsoft.DocumentDB/databaseAccounts@2024-11-15' existing = {
  name: cosmosAccountName
}

resource insights 'Microsoft.Insights/components@2020-02-02' existing = {
  name: insightsName
}

resource vault 'Microsoft.KeyVault/vaults@2024-11-01' existing = {
  name: keyVaultName
}

resource foundry 'Microsoft.CognitiveServices/accounts@2025-06-01' existing = {
  name: foundryAccountName

  resource project 'projects' existing = {
    name: foundryProjectName
  }
}

resource plan 'Microsoft.Web/serverfarms@2024-04-01' = {
  name: 'plan-myag'
  location: location
  kind: 'functionapp'
  sku: { tier: 'FlexConsumption', name: 'FC1' }
  properties: { reserved: true }
}

resource functionApp 'Microsoft.Web/sites@2024-04-01' = {
  name: 'func-myag'
  location: location
  kind: 'functionapp,linux'
  identity: { type: 'SystemAssigned' }
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    siteConfig: {
      minTlsVersion: '1.2'
      // Lets the portal's Test/Run page call the functions.
      cors: { allowedOrigins: ['https://portal.azure.com'] }
      appSettings: [
        { name: 'AzureWebJobsStorage__accountName', value: storageAccountName }
        { name: 'APPLICATIONINSIGHTS_CONNECTION_STRING', value: insights.properties.ConnectionString }
        { name: 'COSMOS_ENDPOINT', value: cosmosEndpoint }
        { name: 'COSMOS_DATABASE', value: cosmosDatabaseName }
        { name: 'COSMOS_CONTAINER', value: cosmosContainers.events }
        { name: 'COSMOS_CONFIG_CONTAINER', value: cosmosContainers.config }
        { name: 'COSMOS_ARCHIVE_CONTAINER', value: cosmosContainers.archive }
        { name: 'COSMOS_SPAM_CONTAINER', value: cosmosContainers.spam }
        { name: 'COSMOS_TASKS_CONTAINER', value: cosmosContainers.tasks }
        { name: 'COSMOS_CHATS_CONTAINER', value: cosmosContainers.chats }
        // The change feed trigger signs in with the Function App's identity.
        { name: 'COSMOS_CONNECTION__accountEndpoint', value: cosmosEndpoint }
        { name: 'COSMOS_ACTIONS_CONTAINER', value: cosmosContainers.actions }
        { name: 'MAIL_KEY_VAULT_URL', value: keyVaultUri }
        // The hosted agents, which azd deploys (deploy/publish-agent.ps1).
        { name: 'AGENT_ENDPOINT', value: '${foundryProjectEndpoint}/agents/email-agent/endpoint/protocols/openai' }
        { name: 'ASSISTANT_AGENT_ENDPOINT', value: '${foundryProjectEndpoint}/agents/assistant-agent/endpoint/protocols/openai' }
        { name: 'SPAM_AGENT_ENDPOINT', value: '${foundryProjectEndpoint}/agents/spam-agent/endpoint/protocols/openai' }
      ]
    }
    functionAppConfig: {
      deployment: {
        storage: {
          type: 'blobContainer'
          value: deploymentContainerUrl
          authentication: { type: 'SystemAssignedIdentity' }
        }
      }
      runtime: { name: 'node', version: '24' }
      scaleAndConcurrency: { instanceMemoryMB: 2048, maximumInstanceCount: 40 }
    }
  }
}

resource appStorageAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = [for role in items(appStorageRoles): {
  scope: storage
  name: guid(storage.id, functionApp.id, role.value)
  properties: {
    principalId: functionApp.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.value)
  }
}]

// Cosmos DB data access has its own roles; this is the built-in Data Contributor.
var cosmosDataContributor = '${cosmos.id}/sqlRoleDefinitions/00000000-0000-0000-0000-000000000002'

resource appCosmosAccess 'Microsoft.DocumentDB/databaseAccounts/sqlRoleAssignments@2024-11-15' = {
  parent: cosmos
  name: guid(cosmos.id, functionApp.id, cosmosDataContributor)
  properties: {
    principalId: functionApp.identity.principalId
    roleDefinitionId: cosmosDataContributor
    scope: cosmos.id
  }
}

// The Function App saves each refreshed sign-in, so reading is not enough.
resource appVaultAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: vault
  name: guid(vault.id, functionApp.id, keyVaultSecretsOfficer)
  properties: {
    principalId: functionApp.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', keyVaultSecretsOfficer)
  }
}

resource appAgentAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: foundry::project
  name: guid(foundry::project.id, functionApp.id, foundryAgentConsumer)
  properties: {
    principalId: functionApp.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', foundryAgentConsumer)
  }
}

output functionAppName string = functionApp.name
output functionAppHostName string = functionApp.properties.defaultHostName
