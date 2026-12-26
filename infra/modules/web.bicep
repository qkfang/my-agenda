@description('Region for all resources.')
param location string

@description('Client ID of the web app sign-in registration, printed by register-web.ps1.')
param webClientId string

@description('Entra object ID of the person who runs "npm run connect" and may use the web app.')
param connectUserObjectId string

@description('Name of the Function App that holds the mailbox sign-ins and runs the agents.')
param functionAppName string

@description('Default host name of the Function App.')
param functionAppHostName string

resource functionApp 'Microsoft.Web/sites@2024-04-01' existing = {
  name: functionAppName
}

// The web app's own API key, so it can be changed without affecting anything else that calls the Function App.
resource webKey 'Microsoft.Web/sites/host/functionKeys@2024-04-01' = {
  name: '${functionAppName}/default/web'
  properties: { name: 'web' }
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
        { name: 'ALLOWED_USER_ID', value: connectUserObjectId }
        // The web app reads and changes everything through the Function App; it has no access to Cosmos DB.
        { name: 'FUNCTION_URL', value: 'https://${functionAppHostName}' }
        { name: 'FUNCTION_KEY', value: listKeys('${functionApp.id}/host/default', '2024-04-01').functionKeys.web }
        { name: 'SCM_DO_BUILD_DURING_DEPLOYMENT', value: 'false' }
      ]
    }
  }
  dependsOn: [webKey]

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

output webAppName string = webApp.name
