@description('Client ID of the web app sign-in registration, printed by register-web.ps1.')
@minLength(36)
@maxLength(36)
param webClientId string

@description('Region for all resources.')
param location string = resourceGroup().location

@description('Entra object ID of the person who runs "npm run connect" and may use the web app. Defaults to whoever deploys.')
param connectUserObjectId string = deployer().objectId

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
      globalValidation: {
        requireAuthentication: true
        unauthenticatedClientAction: 'RedirectToLoginPage'
        redirectToProvider: 'azureactivedirectory'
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
      login: { tokenStore: { enabled: false } }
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

output webAppName string = webApp.name
output functionAppName string = functionApp.name
output storageAccountName string = storage.name
output cosmosAccountName string = cosmos.name
