@description('Region for all resources.')
param location string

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

output insightsName string = insights.name
