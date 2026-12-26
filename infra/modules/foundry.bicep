@description('Region for all resources.')
param location string

@description('Entra object ID of the person who runs "npm run connect" and may use the web app.')
param connectUserObjectId string

@description('Entra object ID of the person who deploys the template.')
param deployerObjectId string

@description('Deploy the gpt-5.6-sol model to Foundry. Needs GlobalStandard quota for it in the region.')
param deployGptModel bool

@description('Name of the Application Insights component that traces agents.')
param insightsName string

var foundryName = 'foundry-myag'
var foundryUser = '53ca6127-db72-4b80-b1b0-d745d6d5456d'
var foundryProjectManager = 'eadc314b-1a2d-4efa-be10-5d325db5065e'
var acrPull = '7f951dda-4ed3-4680-a7ca-43fe172d538d'
var developerRegistryRoles = {
  // Push a locally built image.
  acrPush: '8311e382-0749-4cb8-b61a-304f252e45ec'
  // Build in the registry with "az acr build".
  tasksContributor: 'fb382eab-e894-4461-af04-94435c366c3f'
}

resource insights 'Microsoft.Insights/components@2020-02-02' existing = {
  name: insightsName
}

resource foundry 'Microsoft.CognitiveServices/accounts@2025-06-01' = {
  name: foundryName
  location: location
  kind: 'AIServices'
  sku: { name: 'S0' }
  identity: { type: 'SystemAssigned' }
  properties: {
    allowProjectManagement: true
    customSubDomainName: foundryName
    disableLocalAuth: true
    publicNetworkAccess: 'Enabled'
  }

  resource project 'projects' = {
    name: 'proj-myag'
    location: location
    identity: { type: 'SystemAssigned' }
    properties: {}
  }

  resource gpt 'deployments' = if (deployGptModel) {
    name: 'gpt-5.6-sol'
    // Capacity is in thousands of tokens per minute.
    sku: { name: 'GlobalStandard', capacity: 10 }
    properties: {
      model: { format: 'OpenAI', name: 'gpt-5.6-sol', version: '2026-07-09' }
    }
    // The account rejects changes to two child resources at once.
    dependsOn: [project]
  }
}

resource connectUserFoundryAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: foundry
  name: guid(foundry.id, connectUserObjectId, foundryUser)
  properties: {
    principalId: connectUserObjectId
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', foundryUser)
  }
}

// Holds the container images that Foundry runs as hosted agents.
resource registry 'Microsoft.ContainerRegistry/registries@2025-11-01' = {
  name: 'acrmyag'
  location: location
  sku: { name: 'Basic' }
  properties: {
    adminUserEnabled: false
    // AcrPull and AcrPush do not work with repository (ABAC) permissions.
    roleAssignmentMode: 'LegacyRegistryPermissions'
    policies: { azureADAuthenticationAsArmPolicy: { status: 'enabled' } }
  }
}

resource registryConnection 'Microsoft.CognitiveServices/accounts/projects/connections@2025-06-01' = {
  parent: foundry::project
  name: registry.name
  properties: {
    category: 'ContainerRegistry'
    target: registry.properties.loginServer
    authType: 'ManagedIdentity'
    isSharedToAll: true
    credentials: {
      clientId: foundry::project.identity.principalId
      resourceId: registry.id
    }
    metadata: { ResourceId: registry.id }
  }
  dependsOn: [foundry::gpt]
}

// Foundry traces agents to Application Insights, and gives hosted agents its connection string.
resource insightsConnection 'Microsoft.CognitiveServices/accounts/projects/connections@2025-06-01' = {
  parent: foundry::project
  name: insights.name
  properties: {
    category: 'AppInsights'
    target: insights.id
    authType: 'ApiKey'
    isSharedToAll: true
    credentials: { key: insights.properties.ConnectionString }
    metadata: { ApiType: 'Azure', ResourceId: insights.id }
  }
  // The account rejects changes to two child resources at once.
  dependsOn: [registryConnection]
}

// Foundry pulls agent images as the project's identity.
resource projectRegistryAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: registry
  name: guid(registry.id, foundry::project.id, acrPull)
  properties: {
    principalId: foundry::project.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', acrPull)
  }
}

resource projectFoundryAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: foundry
  name: guid(foundry.id, foundry::project.id, foundryUser)
  properties: {
    principalId: foundry::project.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', foundryUser)
  }
}

resource connectUserRegistryAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = [for role in items(developerRegistryRoles): {
  scope: registry
  name: guid(registry.id, connectUserObjectId, role.value)
  properties: {
    principalId: connectUserObjectId
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.value)
  }
}]

// Needed to create hosted agents in the project.
resource connectUserProjectAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: foundry::project
  name: guid(foundry::project.id, connectUserObjectId, foundryProjectManager)
  properties: {
    principalId: connectUserObjectId
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', foundryProjectManager)
  }
}

// The pipeline that deploys this template also creates the email agent. When you deploy it
// yourself, the assignment above already covers you.
resource deployerProjectAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (deployerObjectId != connectUserObjectId) {
  scope: foundry::project
  name: guid(foundry::project.id, deployerObjectId, foundryProjectManager)
  properties: {
    principalId: deployerObjectId
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', foundryProjectManager)
  }
}

output foundryAccountName string = foundry.name
output foundryProjectName string = foundry::project.name
output foundryProjectEndpoint string = foundry::project.properties.endpoints['AI Foundry API']
output foundryOpenAIEndpoint string = 'https://${foundryName}.openai.azure.com/openai/v1/'
output containerRegistryName string = registry.name
output containerRegistryLoginServer string = registry.properties.loginServer
