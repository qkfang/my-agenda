using './main.bicep'

// Application (client) ID of the existing Entra app registration.
param hotmailClientId = '19fd09cb-658a-4970-9dc5-be437333d7d0'

// Also used by deploy.ps1 when it creates the resource group.
param location = 'australiaeast'
