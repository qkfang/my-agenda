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

module monitoring 'modules/monitoring.bicep' = {
  name: 'monitoring'
  params: {
    location: location
  }
}

module data 'modules/data.bicep' = {
  name: 'data'
  params: {
    location: location
    connectUserObjectId: connectUserObjectId
  }
}

module vault 'modules/vault.bicep' = {
  name: 'vault'
  params: {
    location: location
    connectUserObjectId: connectUserObjectId
    deployerObjectId: deployer().objectId
  }
}

module foundry 'modules/foundry.bicep' = {
  name: 'foundry'
  params: {
    location: location
    connectUserObjectId: connectUserObjectId
    deployerObjectId: deployer().objectId
    deployGptModel: deployGptModel
    insightsName: monitoring.outputs.insightsName
  }
}

// The Function App holds the mailbox sign-ins and reaches the agents through Foundry.
module functions 'modules/functions.bicep' = {
  name: 'functions'
  params: {
    location: location
    storageAccountName: data.outputs.storageAccountName
    deploymentContainerUrl: data.outputs.deploymentContainerUrl
    cosmosAccountName: data.outputs.cosmosAccountName
    cosmosEndpoint: data.outputs.cosmosEndpoint
    cosmosDatabaseName: data.outputs.cosmosDatabaseName
    cosmosContainers: data.outputs.cosmosContainers
    insightsName: monitoring.outputs.insightsName
    keyVaultName: vault.outputs.keyVaultName
    keyVaultUri: vault.outputs.keyVaultUri
    foundryAccountName: foundry.outputs.foundryAccountName
    foundryProjectName: foundry.outputs.foundryProjectName
    foundryProjectEndpoint: foundry.outputs.foundryProjectEndpoint
  }
}

module web 'modules/web.bicep' = {
  name: 'web'
  params: {
    location: location
    webClientId: webClientId
    connectUserObjectId: connectUserObjectId
    cosmosAccountName: data.outputs.cosmosAccountName
    cosmosEndpoint: data.outputs.cosmosEndpoint
    cosmosDatabaseName: data.outputs.cosmosDatabaseName
    cosmosContainers: data.outputs.cosmosContainers
    functionAppName: functions.outputs.functionAppName
    functionAppHostName: functions.outputs.functionAppHostName
  }
}

output webAppName string = web.outputs.webAppName
output functionAppName string = functions.outputs.functionAppName
output storageAccountName string = data.outputs.storageAccountName
output cosmosAccountName string = data.outputs.cosmosAccountName
output foundryAccountName string = foundry.outputs.foundryAccountName
output foundryProjectEndpoint string = foundry.outputs.foundryProjectEndpoint
output containerRegistryName string = foundry.outputs.containerRegistryName
output containerRegistryLoginServer string = foundry.outputs.containerRegistryLoginServer
output keyVaultName string = vault.outputs.keyVaultName
output foundryOpenAIEndpoint string = foundry.outputs.foundryOpenAIEndpoint
