# my-agenda

An Azure Function App that pulls emails and calendar events from a personal
Hotmail / Outlook.com account through Microsoft Graph, with read-only access.

## How it works

```mermaid
flowchart LR
  U[You, once:<br/>npm run connect] -- Hotmail sign-in --> A[(Private blob<br/>sign-in tokens)]
  T[Hourly timer / POST pull] --> F[Function App]
  A <--> F
  F -- Mail.Read, Calendars.Read --> G[Microsoft Graph]
  F --> B[(Private blob<br/>latest.json)]
  F --> C[(Cosmos DB<br/>events)]
```

| Setting | Value |
| --- | --- |
| Account type | Personal Microsoft accounts only |
| Authority | `https://login.microsoftonline.com/consumers` |
| Flow | Authorization code + PKCE, no client secret |
| Permissions | Delegated `Mail.Read` and `Calendars.Read`, plus `offline_access` |

You sign in once from your own computer. The Function App then refreshes the
sign-in by itself on every pull.

Two different accounts are involved:

| Where | Account |
| --- | --- |
| `az login` and the Azure portal | Your Azure **work** account |
| The browser page opened by `npm run connect` | Your **Hotmail** account |

The app registration belongs to your Azure tenant. Nothing is registered in Hotmail.

### Layout

| Path | Contents |
| --- | --- |
| `src/func` | The Function App: code, tests and its Node.js and host configuration |
| `infra` | App registration script, Bicep template and parameter file |
| `deploy` | Scripts that create the Azure resources and publish the Function App |

## Set up

Needs PowerShell 7, the Azure CLI and Node.js 24+. Running locally also needs
Azure Functions Core Tools v4.
Your Azure account needs permission to create role assignments in the resource
group (for example, Owner). Use one PowerShell window, starting in the repository
root.

You also need an Entra app registration for personal Microsoft accounts only, with
the public client redirect URI `http://localhost` and the delegated permissions
listed above. Its client ID goes in `infra/main.bicepparam`. To create one, run
`az login` and then `.\infra\register-app.ps1`, which prints the client ID. If a
registration named `my-agenda-hotmail` already exists, it prints that one's ID.

`register-app.ps1` only registers the app in your Azure tenant. It does **not** sign
you in to Hotmail; `npm run connect` in step 2 does that.

| Command | What it does | When to run it |
| --- | --- | --- |
| `.\infra\register-app.ps1` | Creates the app registration | Once; skip it if you already have a client ID |
| `npm run connect` | Signs you in to Hotmail and saves the tokens | After creating the storage account, or when a pull returns HTTP 409 |

**1. Create the Azure resources**

```powershell
az login
$out = .\deploy\deploy.ps1
$clientId = $out.clientId
$app = $out.functionAppName
```

The script deploys `infra/main.bicep` with the parameters in `infra/main.bicepparam`
to `rg-my-agenda` in the active Azure subscription, creating the group if needed,
and prints each resource's status while it runs.
Change the client ID or region in the parameter file.

The template includes a serverless Cosmos DB account with a `myag` database
and an `events` container (partition key `/type`). The Function App and the person
who deployed can read and write its data with Entra ID; account keys are disabled.
The app gets the address and names in `COSMOS_ENDPOINT`, `COSMOS_DATABASE` and
`COSMOS_CONTAINER`.

**2. Sign in to Hotmail**

This opens your browser. Sign in with your Hotmail account and approve read access
to mail and calendars. The tokens are saved to the `hotmail-auth` blob container,
and the Function App refreshes them itself, so publishing or redeploying to the same
storage account does not need another sign-in.

```powershell
Set-Location .\src\func
npm ci
$env:HOTMAIL_CLIENT_ID = $clientId
$env:AzureWebJobsStorage__accountName = $out.storageAccountName
npm run connect
```

If this reports an authorization error, wait a few minutes for the new storage
permission to take effect and try again.

To sign in again from a new window, `$clientId` and `$out` are gone: use the client
ID in `infra/main.bicepparam` and the name of the storage account in `rg-my-agenda`.

**3. Publish**

```powershell
Set-Location ..\..
.\deploy\publish-func.ps1 -FunctionAppName $app
```

The script builds a copy of `src/func` with production dependencies only and zip
deploys it. Without `-FunctionAppName`, it uses the only Function App in
`rg-my-agenda`.

## Use

```powershell
$base = "https://$app.azurewebsites.net/api/hotmail"
$key = az functionapp keys list -g rg-my-agenda -n $app --query functionKeys.default -o tsv
Invoke-RestMethod -Method Post "$base/pull" -Headers @{ "x-functions-key" = $key }
Invoke-RestMethod "$base/snapshot" -Headers @{ "x-functions-key" = $key }
```

| Function | Purpose |
| --- | --- |
| `POST /api/hotmail/pull` | Pull now; returns counts |
| `GET /api/hotmail/snapshot` | Return the last successful snapshot |
| `hotmailScheduledPull` | Pull every hour |

Each snapshot replaces the previous one and contains:

- **Emails:** all Inbox mail from the last 7 days, with bodies as plain text.
  Attachments are not downloaded.
- **Calendars:** events in every calendar for the next 30 days, with recurring
  events expanded. Times are in UTC.

A failed pull leaves the previous snapshot in place.

### Cosmos DB items

Each pull also saves every email and calendar event as its own item in `events`:

| Field | Value |
| --- | --- |
| `id` | Hash of the source, type and `sourceId` |
| `type` | `email` or `calendar` (the partition key) |
| `source` | `hotmail` |
| `sourceId` | Microsoft Graph immutable ID, which stays the same when mail moves folders |
| `dateTime` | When the email was received or the event starts (UTC) |
| `fetchedAt` | When the item was first saved |
| `updatedAt` | When its content last changed |
| `contentHash` | Used to detect changes |
| `data` | The email or event; email bodies are cut at 400,000 characters |

A pull creates new items, rewrites changed ones and leaves the rest untouched.
The response counts them as `items.created`, `items.updated` and `items.unchanged`.
Items are never deleted, so an event removed from the calendar stays in Cosmos DB.
A failed pull can leave some items saved; the next pull completes them.

Without `COSMOS_ENDPOINT`, as when running locally, only the snapshot is saved.

## Run locally

Start [Azurite](https://learn.microsoft.com/en-us/azure/storage/common/storage-use-azurite),
then in `src/func`:

```powershell
Copy-Item .\local.settings.example.json .\local.settings.json   # then set HOTMAIL_CLIENT_ID in it
$env:HOTMAIL_CLIENT_ID = "<client ID>"
$env:AzureWebJobsStorage = "UseDevelopmentStorage=true"
npm run connect
npm start
```

This needs only the app registration, not the other Azure resources. `npm test`
needs only `npm ci`.

## Good to know

- **Signing in again:** if you change your password, revoke access or leave the app
  stopped for months, pulls return HTTP 409. Run step 2 again.
- **Tokens:** the `hotmail-auth` blob container holds the sign-in, which can read the
  mailbox. Only the Function App and the person who deployed get access to it. Azurite
  stores it unencrypted on your computer.
- **Revoking access:** remove the app at <https://account.live.com/consent/Manage>.

References: [register an app](https://learn.microsoft.com/en-us/graph/auth-register-app-v2),
[authorization code flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow),
[list messages](https://learn.microsoft.com/en-us/graph/api/user-list-messages?view=graph-rest-1.0),
[calendar view](https://learn.microsoft.com/en-us/graph/api/calendar-list-calendarview?view=graph-rest-1.0).
