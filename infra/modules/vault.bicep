@description('Region for all resources.')
param location string

@description('Entra object ID of the person who runs "npm run connect" and may use the web app.')
param connectUserObjectId string

@description('Entra object ID of the person who deploys the template.')
param deployerObjectId string

var keyVaultSecretsOfficer = 'b86a8fe4-44ce-4948-aee5-eccb2c155cd7'
var keyVaultSecretsUser = '4633458b-17de-408a-b874-0445c86b69e6'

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

// The pipeline that deploys this template also reads the token to publish the agent.
// The role covers the whole vault, so the pipeline can read the sign-ins too.
resource deployerVaultAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: vault
  name: guid(vault.id, deployerObjectId, keyVaultSecretsUser)
  properties: {
    principalId: deployerObjectId
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', keyVaultSecretsUser)
  }
}

output keyVaultName string = vault.name
output keyVaultUri string = vault.properties.vaultUri
