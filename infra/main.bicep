@description('Client ID of the web app sign-in registration, printed by register-web.ps1.')
@minLength(36)
@maxLength(36)
param webClientId string

@description('Region for all resources.')
param location string = resourceGroup().location

@description('Entra object ID of the person who runs "npm run connect" and may use the web app. Defaults to whoever deploys.')
param connectUserObjectId string = deployer().objectId

@description('Deploy the gpt-5.6-sol model to Foundry. Needs GlobalStandard quota for it in the region.')
param deployGptModel bool = true

var foundryName = 'foundry-myag'
var foundryUser = '53ca6127-db72-4b80-b1b0-d745d6d5456d'
var foundryProjectManager = 'eadc314b-1a2d-4efa-be10-5d325db5065e'
// Can call agents, but not create or change them.
var foundryAgentConsumer = 'eed3b665-ab3a-47b6-8f48-c9382fb1dad6'
var acrPull = '7f951dda-4ed3-4680-a7ca-43fe172d538d'
var developerRegistryRoles = {
  // Push a locally built image.
  acrPush: '8311e382-0749-4cb8-b61a-304f252e45ec'
  // Build in the registry with "az acr build".
  tasksContributor: 'fb382eab-e894-4461-af04-94435c366c3f'
}
var keyVaultSecretsOfficer = 'b86a8fe4-44ce-4948-aee5-eccb2c155cd7'
var keyVaultSecretsUser = '4633458b-17de-408a-b874-0445c86b69e6'
var deploymentContainer = 'app-package'
var blobDataContributor = 'ba92f5b4-2d11-453d-a403-e96b0029c9fe'
var appStorageRoles = {
  blobDataOwner: 'b7e6dc6d-f1e8-4753-8033-0f276bb0955b'
  queueDataContributor: '974c5e8b-45b9-4653-ba55-5f855dd0fb88'
  tableDataContributor: '0a9a7e1f-b9d0-4cc4-a60d-0319b160aaa3'
}

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: 'stmyag'
  location: location
  sku: { name: 'Standard_LRS' }
  kind: 'StorageV2'
  properties: {
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
  }

  resource blobs 'blobServices' = {
    name: 'default'

    resource package 'containers' = {
      name: deploymentContainer
    }
  }
}

resource cosmos 'Microsoft.DocumentDB/databaseAccounts@2024-11-15' = {
  name: 'cosmos-myag'
  location: location
  kind: 'GlobalDocumentDB'
  properties: {
    databaseAccountOfferType: 'Standard'
    capabilities: [{ name: 'EnableServerless' }]
    locations: [{ locationName: location, failoverPriority: 0 }]
    consistencyPolicy: { defaultConsistencyLevel: 'Session' }
    disableLocalAuth: true
    minimalTlsVersion: 'Tls12'
  }

  resource database 'sqlDatabases' = {
    name: 'myag'
    properties: {
      resource: { id: 'myag' }
    }

    resource events 'containers' = {
      name: 'events'
      properties: {
        resource: {
          id: 'events'
          partitionKey: { paths: ['/type'], kind: 'Hash' }
          indexingPolicy: {
            includedPaths: [{ path: '/*' }]
            // Email bodies are large and not searched by value.
            excludedPaths: [{ path: '/data/body/?' }]
          }
        }
      }
    }

    // The app's own records, such as when each mailbox was last pulled.
    resource config 'containers' = {
      name: 'config'
      properties: {
        resource: {
          id: 'config'
          partitionKey: { paths: ['/type'], kind: 'Hash' }
        }
      }
    }

    // Deleted emails and events, moved here from events so nothing is lost.
    resource archive 'containers' = {
      name: 'archive'
      properties: {
        resource: {
          id: 'archive'
          partitionKey: { paths: ['/type'], kind: 'Hash' }
          indexingPolicy: {
            includedPaths: [{ path: '/*' }]
            excludedPaths: [{ path: '/data/body/?' }]
          }
        }
      }
    }

    // Spam pulled on request, kept out of events so the agenda and the agent never see it.
    resource spam 'containers' = {
      name: 'spam'
      properties: {
        resource: {
          id: 'spam'
          partitionKey: { paths: ['/type'], kind: 'Hash' }
          indexingPolicy: {
            includedPaths: [{ path: '/*' }]
            excludedPaths: [{ path: '/data/body/?' }]
          }
        }
      }
    }

    // The assistant's saved conversations.
    resource chats 'containers' = {
      name: 'chats'
      properties: {
        resource: {
          id: 'chats'
          partitionKey: { paths: ['/type'], kind: 'Hash' }
          indexingPolicy: {
            includedPaths: [{ path: '/*' }]
            // Message text is not searched.
            excludedPaths: [{ path: '/text/?' }]
          }
        }
      }
    }

    // The action queue: every change to a mailbox, waiting for review or already carried out.
    resource actions 'containers' = {
      name: 'actions'
      properties: {
        resource: {
          id: 'actions'
          partitionKey: { paths: ['/id'], kind: 'Hash' }
        }
      }
    }

    // Where the worker's trigger keeps its place in the actions change feed.
    // The app's identity cannot create containers, so it is created here.
    resource leases 'containers' = {
      name: 'leases'
      properties: {
        resource: {
          id: 'leases'
          partitionKey: { paths: ['/id'], kind: 'Hash' }
        }
      }
    }
  }
}

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: 'log-myag'
  location: location
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
  }
}

resource insights 'Microsoft.Insights/components@2020-02-02' = {
  name: 'appi-myag'
  location: location
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: logs.id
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
        { name: 'AzureWebJobsStorage__accountName', value: storage.name }
        { name: 'APPLICATIONINSIGHTS_CONNECTION_STRING', value: insights.properties.ConnectionString }
        { name: 'COSMOS_ENDPOINT', value: cosmos.properties.documentEndpoint }
        { name: 'COSMOS_DATABASE', value: cosmos::database.name }
        { name: 'COSMOS_CONTAINER', value: cosmos::database::events.name }
        { name: 'COSMOS_CONFIG_CONTAINER', value: cosmos::database::config.name }
        { name: 'COSMOS_ARCHIVE_CONTAINER', value: cosmos::database::archive.name }
        { name: 'COSMOS_SPAM_CONTAINER', value: cosmos::database::spam.name }
        { name: 'COSMOS_CHATS_CONTAINER', value: cosmos::database::chats.name }
        // The change feed trigger signs in with the Function App's identity.
        { name: 'COSMOS_CONNECTION__accountEndpoint', value: cosmos.properties.documentEndpoint }
        { name: 'COSMOS_ACTIONS_CONTAINER', value: cosmos::database::actions.name }
        { name: 'MAIL_KEY_VAULT_URL', value: vault.properties.vaultUri }
        // The hosted agents, which azd deploys (deploy/publish-agent.ps1).
        { name: 'AGENT_ENDPOINT', value: '${foundry::project.properties.endpoints['AI Foundry API']}/agents/email-agent/endpoint/protocols/openai' }
        { name: 'ASSISTANT_AGENT_ENDPOINT', value: '${foundry::project.properties.endpoints['AI Foundry API']}/agents/assistant-agent/endpoint/protocols/openai' }
        { name: 'SPAM_AGENT_ENDPOINT', value: '${foundry::project.properties.endpoints['AI Foundry API']}/agents/spam-agent/endpoint/protocols/openai' }
      ]
    }
    functionAppConfig: {
      deployment: {
        storage: {
          type: 'blobContainer'
          value: '${storage.properties.primaryEndpoints.blob}${deploymentContainer}'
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

resource connectUserStorageAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: storage
  name: guid(storage.id, connectUserObjectId, blobDataContributor)
  properties: {
    principalId: connectUserObjectId
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', blobDataContributor)
  }
}

// Cosmos DB data access has its own roles; this is the built-in Data Contributor.
var cosmosDataContributor = '${cosmos.id}/sqlRoleDefinitions/00000000-0000-0000-0000-000000000002'
var cosmosDataReader = '${cosmos.id}/sqlRoleDefinitions/00000000-0000-0000-0000-000000000001'

resource appCosmosAccess 'Microsoft.DocumentDB/databaseAccounts/sqlRoleAssignments@2024-11-15' = {
  parent: cosmos
  name: guid(cosmos.id, functionApp.id, cosmosDataContributor)
  properties: {
    principalId: functionApp.identity.principalId
    roleDefinitionId: cosmosDataContributor
    scope: cosmos.id
  }
}

resource connectUserCosmosAccess 'Microsoft.DocumentDB/databaseAccounts/sqlRoleAssignments@2024-11-15' = {
  parent: cosmos
  name: guid(cosmos.id, connectUserObjectId, cosmosDataContributor)
  properties: {
    principalId: connectUserObjectId
    roleDefinitionId: cosmosDataContributor
    scope: cosmos.id
  }
}

// The web app shows mail, so only one signed-in Entra user can reach it.
resource webPlan 'Microsoft.Web/serverfarms@2024-04-01' = {
  name: 'plan-web-myag'
  location: location
  kind: 'linux'
  sku: { tier: 'Free', name: 'F1' }
  properties: { reserved: true }
}

resource webApp 'Microsoft.Web/sites@2024-04-01' = {
  name: 'web-myag'
  location: location
  kind: 'app,linux'
  identity: { type: 'SystemAssigned' }
  properties: {
    serverFarmId: webPlan.id
    httpsOnly: true
    siteConfig: {
      linuxFxVersion: 'NODE|24-lts'
      appCommandLine: 'node dist/server.js'
      minTlsVersion: '1.2'
      ftpsState: 'Disabled'
      appSettings: [
        { name: 'COSMOS_ENDPOINT', value: cosmos.properties.documentEndpoint }
        { name: 'COSMOS_DATABASE', value: cosmos::database.name }
        { name: 'COSMOS_CONTAINER', value: cosmos::database::events.name }
        { name: 'COSMOS_ARCHIVE_CONTAINER', value: cosmos::database::archive.name }
        { name: 'COSMOS_ACTIONS_CONTAINER', value: cosmos::database::actions.name }
        { name: 'COSMOS_SPAM_CONTAINER', value: cosmos::database::spam.name }
        { name: 'COSMOS_CONFIG_CONTAINER', value: cosmos::database::config.name }
        { name: 'ALLOWED_USER_ID', value: connectUserObjectId }
        // The web app sends changes to the Function App, which holds the mailbox sign-ins.
        { name: 'FUNCTION_URL', value: 'https://${functionApp.properties.defaultHostName}' }
        { name: 'FUNCTION_KEY', value: listKeys('${functionApp.id}/host/default', '2024-04-01').functionKeys.default }
        { name: 'SCM_DO_BUILD_DURING_DEPLOYMENT', value: 'false' }
      ]
    }
  }

  resource auth 'config' = {
    name: 'authsettingsV2'
    properties: {
      platform: { enabled: true }
      // Visitors who are not signed in reach the server, which shows them only the login screen.
      globalValidation: {
        requireAuthentication: false
        unauthenticatedClientAction: 'AllowAnonymous'
      }
      identityProviders: {
        azureActiveDirectory: {
          enabled: true
          registration: {
            clientId: webClientId
            openIdIssuer: '${environment().authentication.loginEndpoint}${tenant().tenantId}/v2.0'
          }
          validation: {
            defaultAuthorizationPolicy: {
              allowedPrincipals: { identities: [connectUserObjectId] }
            }
          }
        }
      }
      login: {
        tokenStore: { enabled: false }
        // Sign-in refuses a browser's POST, with an empty 403, unless its origin is listed here, even the app's own.
        allowedExternalRedirectUrls: ['https://${webApp.properties.defaultHostName}']
      }
      httpSettings: { requireHttps: true }
    }
  }
}

resource webCosmosAccess 'Microsoft.DocumentDB/databaseAccounts/sqlRoleAssignments@2024-11-15' = {
  parent: cosmos
  name: guid(cosmos.id, webApp.id, cosmosDataReader)
  properties: {
    principalId: webApp.identity.principalId
    roleDefinitionId: cosmosDataReader
    scope: cosmos.id
  }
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

// The web app's Assistant tab and "Process with agent" buttons reach the agents through the Function App.
resource appAgentAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: foundry::project
  name: guid(foundry::project.id, functionApp.id, foundryAgentConsumer)
  properties: {
    principalId: functionApp.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', foundryAgentConsumer)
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
resource deployerProjectAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (deployer().objectId != connectUserObjectId) {
  scope: foundry::project
  name: guid(foundry::project.id, deployer().objectId, foundryProjectManager)
  properties: {
    principalId: deployer().objectId
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', foundryProjectManager)
  }
}

// Holds the mailbox sign-ins, and the email agent's GitHub token, which is added by hand so it is never in a template.
resource vault 'Microsoft.KeyVault/vaults@2024-11-01' = {
  name: 'kv-myag'
  location: location
  properties: {
    sku: { family: 'A', name: 'standard' }
    tenantId: tenant().tenantId
    enableRbacAuthorization: true
  }
}

resource connectUserVaultAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: vault
  name: guid(vault.id, connectUserObjectId, keyVaultSecretsOfficer)
  properties: {
    principalId: connectUserObjectId
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', keyVaultSecretsOfficer)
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

// The pipeline that deploys this template also reads the token to publish the agent.
// The role covers the whole vault, so the pipeline can read the sign-ins too.
resource deployerVaultAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: vault
  name: guid(vault.id, deployer().objectId, keyVaultSecretsUser)
  properties: {
    principalId: deployer().objectId
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', keyVaultSecretsUser)
  }
}

output webAppName string = webApp.name
output functionAppName string = functionApp.name
output storageAccountName string = storage.name
output cosmosAccountName string = cosmos.name
output foundryAccountName string = foundry.name
output foundryProjectEndpoint string = foundry::project.properties.endpoints['AI Foundry API']
output containerRegistryName string = registry.name
output containerRegistryLoginServer string = registry.properties.loginServer
output keyVaultName string = vault.name
output foundryOpenAIEndpoint string = 'https://${foundryName}.openai.azure.com/openai/v1/'
