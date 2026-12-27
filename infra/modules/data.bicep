@description('Region for all resources.')
param location string

@description('Entra object ID of the person who runs "npm run connect" and may use the web app.')
param connectUserObjectId string

var deploymentContainer = 'app-package'
var blobDataContributor = 'ba92f5b4-2d11-453d-a403-e96b0029c9fe'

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

    // Deleted emails, events and tasks, and handled spam, moved here so nothing is lost.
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

    // Microsoft To Do tasks of Outlook and Hotmail mailboxes.
    resource tasks 'containers' = {
      name: 'tasks'
      properties: {
        resource: {
          id: 'tasks'
          partitionKey: { paths: ['/type'], kind: 'Hash' }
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

resource connectUserCosmosAccess 'Microsoft.DocumentDB/databaseAccounts/sqlRoleAssignments@2024-11-15' = {
  parent: cosmos
  name: guid(cosmos.id, connectUserObjectId, cosmosDataContributor)
  properties: {
    principalId: connectUserObjectId
    roleDefinitionId: cosmosDataContributor
    scope: cosmos.id
  }
}

output storageAccountName string = storage.name
output deploymentContainerUrl string = '${storage.properties.primaryEndpoints.blob}${deploymentContainer}'
output cosmosAccountName string = cosmos.name
output cosmosEndpoint string = cosmos.properties.documentEndpoint
output cosmosDatabaseName string = cosmos::database.name
output cosmosContainers object = {
  events: cosmos::database::events.name
  config: cosmos::database::config.name
  archive: cosmos::database::archive.name
  spam: cosmos::database::spam.name
  tasks: cosmos::database::tasks.name
  chats: cosmos::database::chats.name
  actions: cosmos::database::actions.name
}
