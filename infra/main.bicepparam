using './main.bicep'

// Client ID of the web app sign-in registration (script/register-web.ps1).
// Mailbox client IDs are in the Cosmos DB config container, saved by the script/register-*.ps1 scripts.
param webClientId = '2e82ee1d-2000-4f36-8e85-37db5d0c508b'

// Also used by deploy.ps1 when it creates the resource group.
param location = 'australiaeast'

// Set to true once the subscription has gpt-5.6-sol quota; until then the deployment would fail.
param deployGptModel = false
