# my-agenda

Pulls emails and calendar events from several mailboxes into Azure Cosmos DB and
shows them in a private web app, where you can also organise mail and edit your
calendar. Mailboxes can be personal Outlook / Hotmail, Microsoft 365 work or school,
or Gmail. Outlook and Hotmail mailboxes also have [tasks](#tasks).

## How it works

```mermaid
flowchart LR
  U[You, once per mailbox:<br/>register-*.ps1] -- sign-in --> A[(Key Vault<br/>sign-in tokens)]
  T[15-minute timer / POST pull] --> F[Function App]
  F <-- Telegram: alerts and chat --> P[Your phone]
  A <--> F
  F <-- read and change --> G[Microsoft Graph<br/>Gmail and Google Calendar]
  F --> B[(Private blobs<br/>snapshots)]
  F <--> C[(Cosmos DB<br/>events, config, actions)]
  C -- change feed runs the worker --> F
  W[Web app] <-- reads, changes, decisions and pulls --> F
  N[Agents] <-- reads and proposed changes --> F
  M[MCP clients] <--> F
  Y[You, signed in with Entra ID] --> W
```

Only the Function App reads and writes Cosmos DB. The web app and the agents go
through its [APIs](#function-app), each with its own keys.

You sign in to each mailbox once, from the app's [Control plane](#control-plane) or
your own computer. The Function App then refreshes the sign-in by itself on every
pull.

| Path | Contents |
| --- | --- |
| `src/func` | The Function App |
| `src/web` | The web app that shows the saved records; each page's HTML is in `public/pages`, which the server puts into `public/index.html` |
| `src/email-agent` | A [Foundry hosted agent](#email-agent) that labels emails `Action`, `Info` or `Clean`. `azure.yaml` deploys it |
| `src/assistant-agent` | A Foundry hosted agent behind the [Assistant](#assistant) tab. `azure.yaml` deploys it |
| `src/spam-agent` | A Foundry hosted agent that labels pulled spam `Spam` or `Normal`, behind the [Spam](#spam) tab. `azure.yaml` deploys it |
| `spec` | [JSON Schema and examples](spec/README.md) of the Cosmos DB records |
| `infra` | Bicep template and parameter file |
| `deploy` | Scripts that create the Azure resources and publish the apps and the agent |
| `.github/workflows` | [GitHub Actions](#deploy-with-github-actions) that run those scripts |
| `script` | Registration scripts, and `run.ps1`, which runs the web app on your computer |
| `.sdlc` | Project settings in `config.json` |
| `docs/sdlc` | [Project rules](docs/sdlc/rules.md) |

## Set up

Needs PowerShell 7, the Azure CLI and Node.js 24+. Running the Function App locally
also needs Azure Functions Core Tools v4. Your Azure account needs permission to
create role assignments in the resource group (for example, Owner) and to register
applications. Run everything from the repository root.

**1. Register the web app sign-in** (once)

```powershell
az login
.\script\register-web.ps1
```

Put the printed client ID in `webClientId` in `infra/main.bicepparam`.

**2. Create the Azure resources**

```powershell
.\deploy\deploy.ps1
```

This deploys `infra/main.bicep` to `rg-my-agenda` in the active Azure subscription,
creating the group if needed, and prints each resource's status while it runs.

It includes a serverless Cosmos DB account (`myag` database, `events`, `spam`, `tasks`,
`archive`, `config`, `chats`, `actions` and `leases` containers, account keys disabled) and a web
app on the Free (F1) App Service plan.

It also creates a Microsoft Foundry resource (`foundry-myag`, project `proj-myag`,
keys disabled) and gives the person in `connectUserObjectId` the **Foundry User**
role on it. The subscription needs these resource providers registered once:

```powershell
az provider register -n Microsoft.CognitiveServices --wait
az provider register -n Microsoft.ContainerRegistry --wait
az provider register -n Microsoft.KeyVault --wait
```

The `gpt-5.6-sol` model (version `2026-07-09`, Global Standard) is off by default
in `infra/main.bicepparam`, because a subscription without quota for it fails to
deploy it. Check the limit, request quota in the
[Foundry portal](https://ai.azure.com) if it is 0, then set
`deployGptModel = true` and deploy again:

```powershell
az cognitiveservices usage list -l australiaeast -o table --query "[?name.value=='OpenAI.GlobalStandard.gpt-5.6-sol'].{used:currentValue, limit:limit}"
```

The app does not call the model yet.

The project is connected to Application Insights (`appi-myag`), which the Function
App also writes to. Agent runs appear under **Traces** in the
[Foundry portal](https://ai.azure.com) after a few minutes, with timings, tool calls,
models and token counts. The email agent leaves message text, so also email content,
out of its traces; setting `OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT=true`
on the agent would copy it there.

For [hosted agents](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/deploy-hosted-agent),
it creates a container registry (`acrmyag`, Basic tier, billed daily) connected to
the project. The project's identity can pull images from it. The person in
`connectUserObjectId` can build and push images, and gets **Foundry Project
Manager** on the project to create agents.

This repository has no agent code yet. From a folder with an agent and its
`Dockerfile`, build the image in the registry:

```powershell
az acr build --registry acrmyag --image my-agent:v1 --platform linux/amd64 .
```

Then create an agent version that uses `acrmyag.azurecr.io/my-agent:v1`, as the
linked guide describes.

**3. Add mailboxes** (see below)

**4. Publish**

```powershell
.\deploy\publish-func.ps1
.\deploy\publish-web.ps1
```

## Deploy with GitHub Actions

| Workflow | Runs | On a push to `main` that changes |
| --- | --- | --- |
| `10-infra` | `deploy/deploy.ps1` | `infra/main.bicep`, `infra/main.bicepparam`, `infra/modules/` |
| `20-func` | Tests, then `deploy/publish-func.ps1` | `src/func` |
| `30-web` | Tests, then `deploy/publish-web.ps1` | `src/web` |
| `40-email-agent` | Tests, then `deploy/publish-agent.ps1 -Agent email-agent` | `src/email-agent`, `azure.yaml`, `deploy/publish-agent.ps1` |
| `41-assistant-agent` | Tests, then `deploy/publish-agent.ps1 -Agent assistant-agent` | `src/assistant-agent`, `azure.yaml`, `deploy/publish-agent.ps1` |
| `42-spam-agent` | Tests, then `deploy/publish-agent.ps1 -Agent spam-agent` | `src/spam-agent`, `azure.yaml`, `deploy/publish-agent.ps1` |

Each one also runs when its own workflow or script changes, and can be started from
the **Actions** tab. A new run cancels any earlier run of the same workflow that has
not finished. Cancelling does not stop work Azure has already accepted, such as a
Bicep deployment. The agent workflows share a connection in Foundry, so when several
run, one deploys after another.

Set up once:

```powershell
az login
.\script\register-github.ps1
```

This creates the `sp-github-01` service principal but assigns it no roles. Give it
**Contributor** and **Role Based Access Control Administrator** on `rg-my-agenda`
(**Access control (IAM) > Add role assignment** in the portal).

When `10-infra` deploys the template, it gives the service principal the **Foundry
Project Manager** role on the Foundry project, which the agent workflows need. Do
not assign that role by hand as well: the deployment would fail because it already
exists.

The workflows run in the `dev` GitHub environment. Add the two values the script
prints as secrets of that environment (**Settings > Environments > dev**) or as
repository secrets. The agents' token is not a GitHub secret: it goes in
[Key Vault](#store-the-token).

| Secret | Value |
| --- | --- |
| `AZURE_CREDENTIALS` | JSON with the service principal's `clientId`, `clientSecret`, `tenantId` and `subscriptionId` |
| `CONNECT_USER_OBJECT_ID` | Optional: your own object ID. Without it, `10-infra` keeps the user the web app already allows, so set it only to change that user or before the web app exists |

The client secret expires after one year. Run the script again to replace it, then
update `AZURE_CREDENTIALS`. The agents use the Copilot model `gpt-5.6-sol`; to
use another, add an environment variable named `COPILOT_MODEL`.

The workflows run independently. When one push changes more than the infrastructure,
or on a first deployment, check that `10-infra` succeeded, then re-run `20-func`,
`30-web`, `40-email-agent`, `41-assistant-agent` or `42-spam-agent` if it failed.

## Mailboxes

Each type has a script that saves a mailbox in the Cosmos DB `config` container,
registers the app if needed and opens the browser to sign in. It needs Node.js and
your `az login`, and nothing has to be published afterwards:

```powershell
.\script\register-outlook.ps1 -Name hotmail-work
.\script\register-m365.ps1 -Name work
.\script\register-gmail.ps1 -Name gmail -ClientId <Google client ID>
```

`-Name` is your own label for the mailbox. An existing name signs that mailbox in
again; a new name adds another mailbox. In the browser, pick the matching account,
using **Use another account** if it is not offered. For a walkthrough, see
[Add a second Hotmail](add-hotmail.md).

| Script | Provider | Account | App registration, one per type |
| --- | --- | --- | --- |
| `register-outlook.ps1` | `outlook` | Personal Outlook / Hotmail | `sp-my-agenda-outlook` in your tenant, no secret |
| `register-m365.ps1` | `microsoft365` | Work or school | `sp-my-agenda-microsoft365` in your tenant, multi-tenant, no secret |
| `register-gmail.ps1` | `gmail` | Google | OAuth client you create in Google Cloud Console |

Another mailbox of the same type reuses the client ID already saved for that type,
even if that app has an older name. Each mailbox still has its own sign-in, stored as
JSON in the `mail-auth-<name>` secret of the Key Vault `kv-myag`. Key Vault does not allow
underscores, so a name with one uses `mailbox-auth-<name>` instead, with each `_` written
as `--` and each `-` as `-0`: `my_box` is in `mailbox-auth-my--box`.

Once an Outlook or Microsoft 365 type has a mailbox, you can add more of it with
**Connect new mailbox** on the [Control plane](#control-plane);
Gmail needs only its web client, below.

Names use lowercase letters, digits, hyphens and underscores, and cannot start with an
underscore. Every mailbox is an item of type
`account` in the `config` container. To remove one, delete that item (Data Explorer in
the portal). Its saved items and sign-in stay until you
delete them. A deleted secret keeps its name for 90 days: to sign in under that name
again sooner, first run
`az keyvault secret recover --vault-name kv-myag --name mail-auth-<name>`.
Renaming a mailbox counts as removing it and adding a new one: sign in under the new
name, and expect its mail and events to be saved again beside the old items.

If you signed in before the sign-ins moved to Key Vault, they are still in the
`mail-auth` blob container. After `deploy.ps1` and `publish-func.ps1`, move them once:

```powershell
.\script\move-sign-ins.ps1
```

It saves each one as a secret and then deletes the blob. Until it has run, pulls
report that the mailbox is not connected.

**Microsoft 365:** if the account belongs to another organization, its
administrator will usually need to grant consent before you can sign in.

**Gmail:** in the [Google Cloud Console](https://console.cloud.google.com/):

1. Create a project and enable the **Gmail API** and **Google Calendar API**.
2. Configure the OAuth consent screen (external), with the scopes `gmail.modify`,
   `calendar.readonly` and `calendar.events`. **Publish it to production**: in testing
   mode, Google expires the sign-in after 7 days. For your own use, you can continue
   past the "unverified app" warning.
3. To add Gmail mailboxes on the [Control plane](#control-plane), create an OAuth client
   of type **Web application** with the authorized redirect URI
   `https://web-myag.azurewebsites.net/` (and `http://localhost:8080/` to sign in on your
   computer). Download its JSON, save it in Key Vault, then delete the file:

   ```powershell
   az keyvault secret set --vault-name kv-myag --name google-web-client --file <downloaded.json> --output none
   ```

   Then choose **Connect new mailbox**, **Gmail**.

To use the script instead, create a client of type **Desktop app**. Pass its ID to
`register-gmail.ps1`, and enter its secret when asked. Later script mailboxes reuse
the client, so leave out `-ClientId`. Such a mailbox is signed in again with the script.

Secrets are kept in Key Vault, not in this repository or the app settings.

### Move from direct Cosmos DB access

Earlier versions let the web app and the agents read Cosmos DB. To move an existing
deployment, publish the Function App first, then run `deploy.ps1`, publish the web app
and deploy the agents. Pushed together to `main`, the workflows run at once, so rerun
any that fail once `20-func` has finished.

`deploy.ps1` does not remove access that was already given. Revoke it by deleting the
**Data Reader** role assignments, which only the web app and the agents had:

```powershell
$account = '--account-name', 'cosmos-myag', '--resource-group', 'rg-my-agenda'
$ids = az cosmosdb sql role assignment list @account `
  --query "[?ends_with(roleDefinitionId, '00000000-0000-0000-0000-000000000001')].id" -o tsv
foreach ($id in $ids) { az cosmosdb sql role assignment delete @account --role-assignment-id $id --yes }
```

## Web app

Open <https://web-myag.azurewebsites.net>. The web app has no access to Cosmos DB: it
reads and changes everything through the Function App, with [its own API key](#api-keys).
When no one is signed in it shows a login
screen: choose **Sign in with Microsoft** and use the account you deployed with. Only
that account is allowed. **Sign out**, at the right of the top bar, returns you to the
login screen; a local server has no sign-in, so it shows neither. After updating from a
version without the login screen, run `deploy.ps1` and publish the web app.

The bar at the top switches between [**Home**](#home), [**Summary**](#summary), **Email**,
**Calendar**, [**Tasks**](#tasks), [**Spam**](#spam), [**Assistant**](#assistant), [**Approvals**](#action-queue-and-approvals) and **Control plane**. In
Email and Calendar you can filter by mailbox or [mailbox group](#mailbox-groups) (the tray icon), search, and open any record. An email
opens on its **Content** tab, with its sender, recipients and other fields on **Head**;
an event shows its fields on **Details**. Both have the whole record on a **JSON** tab. Calendar can also show only upcoming events. In Email, point at or click the funnel
icon at the start of the second row and tick any of **Action**, **Info** and **Clean** to show only emails with
those [triage labels](#triage). The drawer icon in the same row, **No Drawer**, is on to begin
with: it leaves out emails in the Drawer folder or label, and its icon is struck through.
Click it to see them. The Summary page's **Show all** button turns it off, to match its
count. The date range (the calendar icon in the second row, after the funnel in Email) offers
**Any date**, **Today**, **3 days**, **7 days**, **30 days** (the default), **90 days**,
**120 days**, **240 days** and **Custom dates**: Email looks at the last days and Calendar at the next ones, both including today.
Calendar also has **From now on**, ticked by default, which hides events that have already
started, including today's all-day ones; untick it to see them.
**Reset filters** (the circular arrow) puts
the filters back to all mailboxes, no search, no categories, **No Drawer** on, the last or
next 30 days, **From now on** ticked and, in Email, latest first. Calendar always lists events by start time, with
those furthest in the future last. In Email, each email starts with a tag
naming its folder or label, such as **Inbox**. Folder tags, and the mailbox tags on emails and
events, each have their own [background colors](#tag-colors). To save space, lists show addresses without their domain; point at one
to see it whole.

### Lists and grids

Email, the Calendar **List**, [Tasks](#tasks) and [Spam](#spam) show as a **Grid** or a **List**,
as last chosen (top left). The grid saves each cell as you change it: email flag,
category and folder; event title, times and location; task title, done, due, importance and
notes; the spam label; and tags on all four. Other fields are read-only. A row that was not
saved turns red and says why. Click a column header to sort the rows shown.

The pencil on a row opens it in a popup. In the grid, a record always opens there. The
Email grid has no open icon: click the subject. Subjects are shown in full, bold when unread.
An email's popup fills the screen. **Esc** closes a popup.

The panel on the left filters by folder, category and tag (spam: by label and tag), with
counts of everything the other filters match, not only of the rows loaded. Drag its edge to
resize it. Drag a row's open icon (in the Email grid its subject, in a list the row) onto an entry to move, categorize, label
or tag it; ticked rows go together. On a narrow screen the panel opens with **☰**.

**Tags** are the app's own: they are saved with the item, not in the mailbox, and pulls keep
them. Type several with commas between; letter case does not matter.

### Mailbox groups

With many mailboxes, put each in a group with the **Group** list on the
[Control plane](#control-plane): **Focus**, **Spare** or **No group**. The mailbox filters
of Email, the Calendar **List**, [Tasks](#tasks) and [Spam](#spam) then offer **Focus group**
and **Spare group**, which show the mail of all the group's mailboxes together. A group is
offered once it has a mailbox in the list. Grouping only filters what you see: every mailbox
is still pulled, and nothing in it changes.

### Telegram

Your own Telegram bot is a two-way channel with the Function App, also when the web app is
closed:

```mermaid
flowchart LR
  P[You, in Telegram] -- message --> W[telegramWebhook]
  W -- queue --> Q[telegramWorker]
  Q <--> A[assistant-agent]
  Q -- reply --> P
  F[Scheduled pull, proposals<br/>and POST /api/messages] -- alerts --> P
```

Set it up once, after deploying the Function App and the [assistant agent](#deploy-it):

1. Install Telegram on your phone. Message [@BotFather](https://t.me/BotFather), send
   `/newbot`, follow the questions and copy the token.
2. On your computer, run the script and follow it: it asks for the token, has you tap
   **Start** in your new bot, confirms the chat is yours and sends a welcome message.

   ```powershell
   az login
   .\script\register-telegram.ps1
   ```

To disconnect, run `.\script\register-telegram.ps1 -Off`. The assistant takes times such as
"tomorrow at 3pm" in your computer's time zone; set another with `-TimeZone`.

**Chat with the assistant.** Ask it anything you can ask on the [Assistant](#assistant)
tab; the conversation is listed there too. Send `/new` to start a new one. Use Telegram's
**Reply** on an alert to ask about it. New calendar events and tasks are added at once; other
changes it proposes are approved in the web app. It reads text messages only.

**Alerts.** The bot also messages you by itself:

| Message | When | Button opens |
| --- | --- | --- |
| New emails | A scheduled pull saves unread emails received in the last day. One message lists them all, with ❗ on those the [email agent](#email-agent) labels `Action` | Email |
| Approval needed | An agent [proposes a change](#propose-a-change-from-an-agent) that waits for you | Approvals |
| Message from your agent | You ask the assistant to send you something, or a client calls `POST /api/messages` | Home |

While Telegram is connected, each scheduled pull that finds new emails starts the email
agent on them, so it **adds `Action`, `Info` or `Clean` to them in your mailbox** and uses
one model request from your Copilot plan for each. This needs the
[agent deployed](#deploy-it). The message is sent once the agent has finished, or after about
5 minutes without its remaining labels. New emails are seen at the next pull, so an alert can
be about 20 minutes late. No new emails, no message; pulls you start yourself send none.

**Privacy and access.** Alerts hold senders and subjects, and your chat holds questions and
answers about your mail. They pass through, and stay on, Telegram's servers; bot chats are
not end-to-end encrypted. Only messages from your own chat are answered. Telegram calls the
webhook with that function's key and a secret, both set by the script. The bot token is
kept in Key Vault (`telegram`): anyone who has it can read what you send the bot.

### Calendar view

The Calendar tab has two sub tabs. **View**, which opens first, lays events out as Outlook
does, by **Day**, **Work week**, **Week** (the default, starting on Monday) or **Month**; the
browser remembers which. **Today**, the arrows and the small month move between dates, and
the boxes under **My calendars** show or hide each mailbox, in its
[tag color](#tag-colors). Click an event to open it, or an empty slot to make a new one
there. Cancelled and orphaned events are struck through. **List** is the list of events,
one line each, with the filters and multiple selection described above; the filters do not
change the view.

The view shows what has been saved. A pull reads events only for the next 30 days, so
earlier dates have what earlier pulls saved, and later ones mostly only what you added here.

### Tag colors

Change the colors on the **Control plane**'s **Colors** tab: pick them, add or
remove a folder, then choose **Save colors**. A color keeps how see-through it is.

They are kept in the Cosmos DB `config` container, in the item with `id` `colors` and
`type` `settings`. The Function App saves the defaults the first time the web app needs
them. You can also edit that item in the Azure portal's **Data Explorer**, then reload
the page. Each value is a CSS color, such as `#0ea5e955`, whose last two digits make it
see-through.

- `folders`: by folder name in lower case, wherever the folder is. Add a name to give
  another folder its own color.
- `otherFolders`: for the rest, one worked out from each folder's name.
- `mailboxes`: given in turn to the mailboxes, in the order of their names.

Delete the item to get the defaults back.

In Email, the sliders icon at the top right of the list holds the display options. **Group
by** **Week**, the default, puts a heading above each week's emails, such as **This week** or
**Last week**, with weeks starting on Monday; **None** is the plain list. The browser remembers
the choice, and **Reset filters** leaves it as it is.

Beside an open record, drag the line between it and the list to resize them, or focus the
line and use the arrow keys. The browser remembers the width; double-click the line to
reset it. On narrow screens, such as phones, a record opens under its row in the list
instead, one at a time.

The F1 plan is free but sleeps when idle, so the first visit can take a minute, and
it has a daily CPU limit.

An opened email first shows its saved text, under a loading bar. If it has HTML, that
replaces the text once the Function App has read it from the mailbox, with its formatting
and images. The bar does not wait for the images, which appear as they arrive. Nothing
extra is saved, so this also works for emails pulled earlier.

- The HTML is shown in a sandbox: its scripts and forms do not run, and links open in a
  new tab.
- Images on the web load straight from the sender's servers, so a sender can tell that
  you opened the email. Plain `http` images, web fonts and linked style sheets are
  blocked.
- Attached inline images are shown up to 10 MB per email.
- Without the Function App, or if the mailbox cannot be read, the text stays.

### Home

The welcome page the app opens on; the **Home** tab and the **My Agenda** title both lead to
it. It shows only a welcome and **Last sign-in**, the time you last signed in to the app, in
your browser's time zone. A local server has no sign-in, so it shows only the welcome.

### Summary

It sums up the saved emails and events of all mailboxes for the chosen date range:
**Today**, **3 days**, **7 days** (the default), **90 days**, **120 days**, **240 days** or
**Custom dates**.

- **Emails**: how many were received in the range and in total, with a count for each
  [triage label](#triage) and for none. The `Action` row is highlighted.
- **Needs action**: the 10 newest emails labelled `Action` in the range.
- **Events**: how many are in the range. For 3 days or more, the last days and the next
  days are counted separately. Cancelled events are left out.
- **Coming up**: the next 10 events of today or of the next days chosen. With custom dates,
  the first 10 events in them.

Each range includes today, except custom dates, which run from the first date to the
last; leave one empty to leave that end open. Days follow your browser's time zone.
Choosing an email or event opens it on its own tab.

### Assistant

A chat with the `assistant-agent`, a [Foundry hosted agent](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/hosted-agents).
Ask it about your saved emails and events, or for a change:

- `Add lunch with Sam on Friday at noon`
- `Draft an email to Alex saying I will be late`
- `Add the elementary competition dates from https://www.vexworlds.com/ to my calendar`

It reads a web page only when you type its address in the chat, so an email or page cannot
send it elsewhere. Addresses on private networks are refused. It reads the page's text
without running scripts or signing in, and some sites block automated readers; it then
says so, and you can paste the text instead.

It adds a **calendar event** without attendees, once or [repeating](#repeating-events), in a
mailbox's default calendar unless you name another, and a [task](#tasks), **at once without
your approval**. Each is still recorded in the [action queue](#action-queue-and-approvals) and
shown under the reply; to undo it, delete the event on the Calendar tab or the task on the
Tasks tab.

It can propose **email drafts**, and changing, completing, reopening or deleting a task. Each
appears under its reply with **Approve** and **Reject**, and also on the
[Approvals](#action-queue-and-approvals) tab. Nothing happens until you approve. An approved
draft is saved in the mailbox's Drafts folder, for you to check and send from your mail app;
nothing is ever sent.

Times are read in your browser's time zone. Enter sends a message and Shift+Enter starts a
new line.

Chats are saved. They are all listed beside the conversation, latest first, by their first
message: open one to read it or continue it, or choose **New chat**. A reply is saved even
if you leave before it arrives, and appears when you open the chat. A chat continues in its
hosted agent session; if Foundry no longer has it, the last 20 messages are sent again to
a new one, without what the agent had read from your mail or web pages. The app cannot
delete chats: to remove one, delete its items in the Cosmos DB `chats` container (Data
Explorer in the portal).

- The agent only holds the keys of the `mailProposals` and `mailMessages` functions, so it
  cannot approve its own proposals, even if an email it reads tries to instruct it. New
  events and tasks are the exception: the Function App approves them, so an email that fools
  the agent could add one. The second key only sends messages to your own
  [Telegram](#telegram). Read a draft and its recipients before you approve it.
- Email content that the agent reads is sent to GitHub Copilot, and anyone who may call
  agents in the Foundry project can ask it about your mail.

It is deployed with the email agent and uses the same [GitHub token](#store-the-token).
After updating from a version without it, run `deploy.ps1`, publish both apps, then
[deploy the agents](#deploy-it). The mailbox must [allow changes](#changes-you-can-make).

To run it on your computer, follow the email agent's
[steps](#run-it-on-your-computer) in `src/assistant-agent`; its `.env.template` says which
keys it needs.

### Tasks

Lists the Microsoft To Do tasks of your Outlook and Hotmail mailboxes with the **Task**
[scope](#mailbox-scope), from all their task
lists. Filter by mailbox or group, status (open, completed or all) or words in the title and notes.
A task's round button completes or reopens it; open it to change or delete it, or add one with **New task**.
Changes are made in To Do at once and saved in the `tasks` container. **Pull tasks** (or
**Tasks** in a pull menu on the Control plane) reads them again, and the scheduled pull does too. A task that has gone
from To Do moves to the `archive` container. Microsoft 365 and Gmail mailboxes have no tasks
here.

A mailbox signed in before tasks were added must be signed in again: choose **Sign in** on
the [Control plane](#control-plane), which also asks for `Tasks.ReadWrite`. Until then, its
mail and calendar work as before. After updating from a version without tasks, run
`deploy.ps1`, publish both apps and deploy the assistant agent.

### Spam

Lists the emails saved by **Spam** pulls on the Control plane, newest first. You can
filter by mailbox or group and label, and open one to read it. Spam is shown only as plain text,
so nothing in it loads or runs. Ctrl-click and Shift-click select several emails, as in
the [other lists](#changes-you-can-make).

The [spam agent](src/spam-agent) labels each email `Spam` (scams, phishing or
advertising) or `Normal` (a genuine email that landed there), with a short
reason. **Check new with spam agent** checks all unchecked emails, newest first;
tick some, or open one, to check exactly those, which also replaces an earlier label. Close
the open one with **×** to check the new ones again.
The label is saved in the `spam` container only: your mailbox is not changed, and
nothing is moved or deleted. Each email is one model request from your Copilot plan, and
the content the agent reads is sent to GitHub Copilot.

**Not spam** reports an email to Microsoft as not junk (`reportMessage`, which improves
its filtering), then moves it from the spam folder to the Inbox in your mailbox. If the
report is refused, the email still moves, and you are told it was not reported. Gmail has
no report for apps to send: there the email moves to the Inbox and loses its Spam label.
Open an email to move that one, or tick several. Its saved copy moves from the `spam`
container to `events`, so it then appears on the Email tab, and the spam record, with the spam
agent's label, is kept in `archive` as a backup. Like your other
[changes](#changes-you-can-make), it goes through the action queue. The agent cannot do
this; a `Normal` label alone moves nothing.

**Delete** moves an email to Deleted Items or Trash, where you can recover it. **Report
phishing** first reports it to Microsoft as phishing (Graph
[`reportMessage`](https://learn.microsoft.com/en-us/graph/api/message-reportmessage)),
then deletes it the same way. If the report is refused, nothing is deleted. Both ask
first, and both move the saved copy to the `archive` container. Gmail has no way for an
app to report phishing. For a Gmail message, **Report phishing** on the opened email opens it
in Gmail, where you choose **More ⋮ > Report phishing**; then **Delete** it here if you like.
Ticking several skips the Gmail ones.

The agent holds only the key of `mailSpamLabels`, which can set `Spam` or `Normal` on
saved spam and nothing else. Publish the Function App, then deploy it with
`.\deploy\publish-agent.ps1 -Agent spam-agent`.

### Control plane

It has two tabs: **Mailboxes**, and **Colors** for the [tag colors](#tag-colors).
**Mailboxes** lists every mailbox, with when it was last fetched
and whether the latest pull worked. A mailbox shows **Never** until it is pulled
successfully. **Group** puts it in a [mailbox group](#mailbox-groups).

The pull icon on a mailbox's row fetches that mailbox straight away, and the one above the
list pulls every mailbox in turn. Both have the same menu: **Pull all** (email, calendar,
spam and tasks), **Email and calendar**, **Spam** and **Tasks** (Outlook and Hotmail only).
A choice the mailbox's [scope](#mailbox-scope) does not cover is turned off.

**Pull emails from** sets how far back the pull menus read: the last 7,
30, 90, 120 or 240 days, or custom dates, by when each email was received. It does not change the
scheduled pull, which reads the last 7 days, or which events are read. A row shows the
counts of its latest pull, and nothing already saved is removed by a shorter range. A
very long range can outlast the request, or pass the limit of 5,000 Outlook emails; pull
it in pieces.

**Spam** in a pull menu reads the spam folder (Outlook: Junk Email) for the same dates and
saves it to the `spam` container in Cosmos DB. It is kept apart, so spam never appears
in Email or Home and the email agent does not read it; see it on the [Spam](#spam) tab.
The scheduled pull leaves spam alone. Outlook
and Gmail delete old spam themselves (after about 30 days), but the saved copies stay.
After updating from a version without it, run `deploy.ps1` and publish both apps.

**Connect new mailbox** adds an Outlook, Microsoft 365 or Gmail account: choose the type and
[scope](#mailbox-scope), sign in, and it is saved and pulled. Without a name, one is made from the address, such as
`hotmail-jo`. An address that is already connected is refused. The first Microsoft mailbox of a
type needs its [register script](#mailboxes), which creates the app registration.

**Sign in** connects a mailbox, or renews its sign-in: it opens Microsoft's or Google's
sign-in page, returns to the Control plane and pulls the mailbox.
The Function App saves the tokens in Key Vault. Signing in to a different account
from the one the mailbox was pulled from changes nothing.

- The app registration needs `http://localhost` and
  `https://web-myag.azurewebsites.net/` as public client redirect URIs. The register
  scripts add them to apps they create. For an older app, run
  `az ad app update --id <client ID> --public-client-redirect-uris http://localhost https://web-myag.azurewebsites.net/`.
- On your computer, open the app as `http://localhost`, not `127.0.0.1`.
- Gmail needs a Google [web client](#mailboxes) set up once. A mailbox added with
  `register-gmail.ps1` is signed in again with that script.

On the Control plane, each mailbox has an agent box (the robot icon) with two choices:

- **Email agent** starts a session of the [email agent](#email-agent) for that mailbox.
  It labels every email that has no `Action`, `Info` or `Clean` label, newest first.
- **Spam agent** has the [spam agent](#spam) check up to 20 of that mailbox's newest
  unchecked spam emails.

The row shows how many got each label.

In **Email**, tick one or more emails, open the agent box (the robot icon) and choose
**Email agent** to have it decide on exactly those. An opened email
has the same box, for that email only. Emails already labelled are reviewed again. The
page follows the run for up to 20 minutes; leaving or reloading it does not stop the agent.

It needs the Function App, so it is not available with `run.ps1 -ReadOnly`. After
updating from a version without it, run `deploy.ps1` and publish both apps. The
agent boxes and buttons also need the [agent deployed](#deploy-it).

#### Mailbox scope

**Scope** on the Control plane sets what each mailbox is used for, and so what its sign-in
asks for. For example, tick **Calendar** and **Task** only on your main mailbox.

| Scope | Outlook / Hotmail | Microsoft 365 | Gmail |
| --- | --- | --- | --- |
| **General** (always on) | `openid`, `profile`, `offline_access` | the same | `openid`, `email`, only when **Email** is off |
| **Email** (with spam) | `Mail.Read`, `Mail.ReadWrite` | the same | `gmail.modify` |
| **Calendar** | `Calendars.Read`, `Calendars.ReadWrite` | the same | `calendar.readonly`, `calendar.events` |
| **Task** | `Tasks.ReadWrite` | not offered | not offered |

A mailbox saved without a choice has every scope its type offers. A new one added with
**Connect new mailbox** starts with **Email** ticked. A scope that is off is not pulled or
changed, and its status and errors are hidden. What was already saved stays. After ticking
a scope the mailbox has not allowed before, choose **Sign in**. Turning one off takes effect
at once, but does not withdraw what Microsoft or Google already granted.

### Changes you can make

| On | Actions |
| --- | --- |
| Email | Mark read or unread, flag (Gmail star), set the Action, Info or Clean category, remove categories, move to a folder, delete, and on the [Spam](#spam) tab, move to the Inbox or report as phishing |
| Calendar | Create, edit and delete events |
| [Tasks](#tasks) | Create, edit, complete, reopen and delete |
| All | Add and remove the app's own [tags](#lists-and-grids) |

An opened email has read, flag, category and move icons, and a **×** on each category to
remove it.

To change several items at once, tick their checkboxes, or the one that selects all of those
shown. Ctrl-click (Cmd-click on a Mac) a row to add or remove just that one without opening it,
and Shift-click to select everything from the last one you clicked to it. A bar then shows how
many are selected, in both list and grid:

- Email: **Keep folder** and **Keep category** choices, applied with **Apply** (**No category**
  removes Action, Info and Clean), tags, flag, delete, read and the agent.
- Calendar: tags and delete.
- Tasks: tags, delete, and done or reopen and importance with **Apply**.
- Spam: tags, delete, **Not spam** and **Report phishing**.

It waits for rows still being saved, does not run while a row is red, and says how many
changed. Rows are unticked once changed, by the bar or by a drop, so the next change takes only
those you tick for it; any that failed stay ticked. Changing a filter or tab clears the
selection. With nothing ticked, it acts on the highlighted row, the one you clicked to open.

The folder choices start with **Drawer**, the folder or label for emails you have reviewed and
want to keep; in an opened email it has the focus, so Enter moves there. A mailbox needs
its own folder or label named Drawer, which can be inside another folder; the app does not
create it. With emails from several mailboxes selected, only the folders
they all have are offered, matched by name, and each email moves within its own mailbox.

Every change goes through the [action queue](#action-queue-and-approvals). Yours are
approved automatically, made in the mailbox itself and saved to Cosmos DB at once.
Nothing sends mail or invitations:

- You cannot send or reply to mail. **Delete** moves an email to Deleted Items or
  Trash, where you can recover it, and removes it from the lists. Nothing is erased for
  good: the saved record of a deleted email or event, or of spam you report, moves to the
  `archive` container.
- The [Assistant](#assistant) can save an email to Drafts, but not send it.
- Events with attendees cannot be edited or deleted here, because that would notify
  them.
- Editing or deleting a repeating event changes only that occurrence.
- Gmail has labels instead of categories and folders: both lists show your labels.
  Moving swaps the Inbox label, or the folder you last moved to, for the new one.
- A moved email stays listed with its new folder, but pulls read only the Inbox, so
  later changes to it are not picked up.

A mailbox must allow changes first. Sign-ins made before this feature, or a
"Sign in to this mailbox again" message, are fixed with **Sign in** on the
[Control plane](#control-plane), or by registering it again with the script for its
type and its saved name:

```powershell
.\script\register-outlook.ps1 -Name qkfang
```

Pulls ask only for read access. Changes use `Mail.ReadWrite` and
`Calendars.ReadWrite`, which cannot send mail. For Gmail, the narrowest scope that
can label mail, `gmail.modify`, would also permit sending; this app never does.

To run the web app on your computer against the deployed Function App (uses your
`az login`):

```powershell
.\script\run.ps1   # http://localhost:8080, reachable only from this computer
```

Changes made this way are made in your real mailboxes. Add `-ReadOnly` to prevent
them, and use `-Port` to listen on another port.

## Action queue and approvals

No change goes straight to a mailbox. It is first saved as an item in the `actions`
container, and a worker in the Function App (`src/func/src/queue.ts`) carries out
the approved ones.

| From | Approval | Carried out by |
| --- | --- | --- |
| Web app, or the `change_mailbox` [MCP tool](#mcp-server) | Automatic; saved with `immediate: true` | The API call that added it, at once |
| The [assistant](#assistant), for a new calendar event or task (`requestedBy` is `assistant-agent`) | Automatic; saved with `immediate: true` | The API call that added it, at once |
| Any other change from an agent | Waits on the **Approvals** tab until you approve or reject it | The change feed trigger |

The Approvals tab also has a **Failed** section, with the latest 50 failed actions and
why each failed, and lists the 20 latest other actions. **Retry** runs a failed action
again at once; tick several, or **Select all**, then **Retry selected**. A failed
change may already have reached the mailbox, so a retry that creates an event or a draft
asks you to check your calendar or Drafts first. **Clear selected** takes the ticked
actions off the list without making them.

Select a row to open it beside the list: the request, its status and any error, with
the whole email or event it changes, and the same buttons.

| Status | Meaning |
| --- | --- |
| `pending` | Waiting for your review |
| `approved` | Waiting for the worker |
| `running` | The worker is making the change |
| `done` | The change was made |
| `failed` | The change failed; `error` says why |
| `rejected` | You rejected it; it never runs |
| `cleared` | It failed and you cleared it; it never runs, and is no longer listed |

The trigger (`mailActionFeed`) follows the Cosmos DB
[change feed](https://learn.microsoft.com/en-us/azure/cosmos-db/change-feed) of the
`actions` container; the `leases` container records how far it has read. It skips
`immediate` actions. After you approve a proposal, the request waits up to 30 seconds
for the trigger, then reports the change as queued. Expect a short delay, which is
longer for the first one after the Function App has been idle.

An action is claimed before it runs, so two workers cannot both make it, and a failed
one is retried only when you ask. A timer (`mailActionSweep`) runs every 5 minutes to
pick up any approved
action left waiting, including an immediate one not started within a minute. It marks
one still `running` after 15 minutes as failed, so check the mailbox before asking
for that change again.

### Repeating events

A new event, but not a changed one, may repeat, with the patterns Outlook has. In the web
app, choose **Repeat** on the new event form; its **On** and **Repeat ends** choices
follow the start date. The assistant can propose them too. Through the API, add `repeat`
to the `event`, for example every other week on two days, ten times:

```json
{ "every": "week", "interval": 2, "days": ["monday", "friday"], "count": 10,
  "timeZone": "Australia/Sydney" }
```

| Field | Meaning |
| --- | --- |
| `every` | Required: `day`, `week`, `month` or `year` |
| `interval` | 1-999, 1 by default: `2` is every other day, week, month or year |
| `days` | Weekday names, such as `"monday"`. For `week`, the days it falls on; with `week`, the days to pick from. The start date's day by default |
| `week` | For `month` and `year`: `first`, `second`, `third`, `fourth` or `last` of `days` in the month |
| `until` | The last date an occurrence may start on |
| `count` | 1-999 occurrences. Use `until`, `count` or neither, for no end |
| `timeZone` | IANA name, `UTC` by default. A timed event keeps its time of day there across daylight saving. All-day events ignore it |

The start date is the first occurrence, so it must fit the pattern. The day of the month
and the month are taken from it.

| Outlook | `repeat` |
| --- | --- |
| Every weekday | `"every": "week"`, `"days"` Monday to Friday |
| Day 15 of every 3 months | `"every": "month"`, `"interval": 3`, starting on a 15th |
| Second Tuesday of every month | `"every": "month"`, `"week": "second"`, starting on one |
| Last weekday of the month | `"every": "month"`, `"week": "last"`, `"days"` Monday to Friday |
| Last day of the month | `"every": "month"`, `"week": "last"`, all seven `"days"` |
| Every year on 1 March | `"every": "year"`, starting on 1 March |
| Fourth Thursday of November | `"every": "year"`, `"week": "fourth"`, starting on one |

Gmail skips a month or year that lacks the start's day, such as the 31st. Only the first
occurrence is saved at once; pulls add the others as they come within 30 days.

### Propose a change from an agent

Create a key for the `mailProposals` function, one per agent:

```powershell
$key = az functionapp function keys set -g rg-my-agenda -n func-myag `
  --function-name mailProposals --key-name my-agent --query value -o tsv
$body = @{
  requestedBy = "my-agent"
  reason      = "Looks like a household bill."
  type        = "email"
  action      = "addCategory"
  id          = "<item ID from the events container>"
  category    = "Bills"
} | ConvertTo-Json
Invoke-RestMethod -Method Post "https://func-myag.azurewebsites.net/api/proposals" `
  -Headers @{ "x-functions-key" = $key } -ContentType application/json -Body $body
```

`requestedBy` is required and `reason` is optional. The other fields are those of
`POST /api/actions`; `parseAction` in `src/func/src/actions.ts` lists them. A new event may
leave out `calendarId`, to use the mailbox's default calendar, or name one in `calendar`.
A new event may also [repeat](#repeating-events).

That key can only propose. **Never give an agent a host key or the
[MCP key](#mcp-server)**, which can also make and approve changes, or write access to
Cosmos DB, which can mark its own actions approved.

Deploy the new containers and settings before publishing: run `deploy.ps1`, then
publish both apps.

## Function App

```powershell
$base = "https://func-myag.azurewebsites.net/api"
$key = az functionapp keys list -g rg-my-agenda -n func-myag --query functionKeys.default -o tsv
Invoke-RestMethod -Method Post "$base/pull" -Headers @{ "x-functions-key" = $key }
Invoke-RestMethod "$base/snapshot?account=qkfang" -Headers @{ "x-functions-key" = $key }
```

| Function | Purpose |
| --- | --- |
| `POST /api/pull` | Pull all mailboxes, or one with `?account=<name>`; returns counts. An optional body `{"since","before","folder"}` sets which emails to read (UTC times), `"folder":"spam"` pulls only spam and `"folder":"tasks"` only [tasks](#tasks) |
| `GET /api/snapshot?account=<name>` | Return the mailbox's last successful pull. `account` is optional with one mailbox |
| `mailScheduledPull` | Pull all mailboxes every 15 minutes, and send [alerts](#telegram) |
| `GET`, `POST /api/mailboxes` | List the mailboxes with their group and last fetch, or put one in a [group](#mailbox-groups) (`account`, and `group`: `Focus`, `Spare` or empty); used by the control plane |
| `GET /api/options?account=<name>` | List the mailbox's folders and writable calendars, or with `&tasks=true` its task lists |
| `GET /api/body?account=<name>&id=<message ID>` | An email's HTML with inline images embedded; used by the web app |
| `POST /api/actions` | Queue one change as `immediate` and carry it out; used by the web app |
| `POST /api/proposals` | Queue one change for review; used by agents. The assistant's new events and tasks are [carried out at once](#action-queue-and-approvals) |
| `POST /api/decisions` | Approve or reject a proposed change, or retry or clear a failed one (`id`, `decision`) |
| `POST /api/connect`, `POST /api/connect/finish` | Start and finish a mailbox sign-in; used by the control plane |
| `POST /api/triage` | Start an [agent session](#agent-input) that triages emails, or with `"task":"spam"` checks spam; returns its run ID at once |
| `GET /api/triage/<id>` | The run's `status`, and its `report` when completed. Add `?task=spam` for a spam agent run |
| `POST /api/spam-labels` | Save the spam agent's `Spam` or `Normal` label, or one set in the web app |
| `POST /api/tags` | Change the app's own [tags](#lists-and-grids) on one item: `type` (`email`, `calendar`, `task` or `spam`), `id`, and `add` and `remove`, or `tags` with the `was` it replaces. Saved at once, without the action queue |
| `GET /api/chat` | The saved [assistant](#assistant) chats, latest first |
| `POST /api/chat` | Send the assistant a message (`message`, `timeZone`, and to continue a chat, `chatId`); returns the chat's `id` at once |
| `GET /api/chat/<id>` | The chat's messages with their proposed changes, and whether a reply is still `running`. Saves a finished reply |
| `POST /api/messages` | Send a message (`text`) to your own [Telegram](#telegram) chat |
| `POST /api/telegram` | Telegram's webhook for the messages you send your bot |
| `telegramWorker` | Ask the assistant each queued Telegram message, and send back its reply |
| `GET`, `POST /api/colors` | Read and save the [tag colors](#tag-colors) |
| `/api/data/...` | The [data APIs](#data-apis), which only read |
| `mailActionFeed` | Carry out changes approved after review, as the change feed reports them |
| `mailActionSweep` | Every 5 minutes, carry out any approved changes left waiting |

### API keys

Every API needs a key in the `x-functions-key` header.

| Key | Can use | Held by |
| --- | --- | --- |
| Host key `web`, made by `deploy.ps1` | Every API, including making and approving changes | The web app |
| Host key `default` | Every API | You |
| `mailData` function key | Only the data APIs, which read | The agents |
| `mailActions`, `mailProposals` or `mailSpamLabels` function key | Only that function | The email, assistant or spam agent |
| `mailMessages` function key | Only sending you a Telegram message | The assistant agent |
| `telegramWebhook` function key | Only the Telegram webhook, which also needs its secret | Telegram |
| System key `mcp_extension` | Every [MCP tool](#mcp-server) | Your MCP clients |

To replace the web app's key, set a new one with
`az functionapp keys set -g rg-my-agenda -n func-myag --key-type functionKeys --key-name web`,
then run `deploy.ps1`, which gives it to the web app. A deployment may also give it a new
value, which it puts in the web app's settings.

### Data APIs

Every query of the saved data, so that the web app and the agents never query Cosmos DB.

| API | Returns |
| --- | --- |
| `GET /api/data/items` | A page of 50 emails and events. Filters: `type`, `mailbox`, `group`, `q`, `category` (repeatable; `None` for no triage label), `folder` (name), `tag`, `noDrawer`, `upcoming`, `order`, `offset`, and a date range `from`, `to`, `fromDay`, `toDay` |
| `GET /api/data/facets/<items, tasks or spam>` | Counts by folder, category, label and tag, for the same filters |
| `GET /api/data/items/<email or calendar>/<id>` | One saved item, or its copy in the archive if deleted |
| `GET /api/data/summary?from=&to=&fromDay=&toDay=` | The emails and events of those days, and email totals by label |
| `POST /api/data/emails/search` | Emails matching an [agent filter](#agent-input), as summaries; `offset` and `limit` page them |
| `GET /api/data/events` | Calendar events, by `since` (now by default), `before`, `search` and `limit` (up to 50) |
| `GET /api/data/spam`, `GET /api/data/spam/<id>` | A page of pulled spam, filtered by `mailbox`, `group`, `label` and `tag`; or one of them in full |
| `GET /api/data/tasks`, `GET /api/data/tasks/<id>` | A page of tasks, filtered by `mailbox`, `group`, `status` (`open` by default, `completed` or `all`), `tag` and `q`, with full notes if `notes=true`; or one of them in full |
| `POST /api/data/spam/search` | The ID and subject of all spam matching `ids`, `mailbox` and `unlabelledOnly` |
| `GET /api/data/mailboxes` | The mailboxes that have saved items, with their group |
| `GET /api/data/status` | Every mailbox with its last fetch and error |
| `GET /api/data/approvals` | Changes waiting for review, failed ones, and recent ones |
| `GET /api/data/colors` | The tag colors |

### MCP server

The APIs are also [MCP](https://modelcontextprotocol.io/) tools, on one server at
`https://func-myag.azurewebsites.net/runtime/webhooks/mcp` (Streamable HTTP). A tool
runs the same code as its API; `src/func/src/tools.ts` lists them. A failed call
answers `{"error": "..."}`. Get the key with:

```powershell
az functionapp keys list -g rg-my-agenda -n func-myag --query systemKeys.mcp_extension -o tsv
```

`.vscode/mcp.json` in this repository has it as the `my-agenda` server, which reads the
key from the `MYAG_MCP_KEY` environment variable, so the key is not saved in the file.
On Windows, set the variable once, pasting the key when asked:

```powershell
.\script\set-mcp-key.ps1
```

Then close every VS Code window, open it again, and start the server with
**MCP: List Servers**. Run the script again if the key changes. The variable is stored
unencrypted, and any program running as you can read it.

**The MCP key allows everything**, including `change_mailbox`, which changes your real
mailboxes without review, and `decide_change`, which approves proposals. Email content
is untrusted and can try to instruct a model, so give the key only to a client that asks
you before it runs a tool, and never to an unattended agent.

A mailbox that fails does not stop the others: its entry in the response has an
`error`. The request itself fails only if every mailbox fails.

Each pull reads:

- **Emails:** all Inbox mail from the last 7 days, or the dates a request asks for,
  with bodies as plain text. Attachments are not downloaded.
- **Calendars:** events in every calendar for the next 30 days, with recurring
  events expanded. Times are in UTC.

## Email agent

`src/email-agent` reviews your saved emails and labels each one with how to process
it. It also answers questions about them and drafts reply text. It is a Microsoft
Agent Framework agent on the GitHub Copilot harness,
[hosted in Foundry](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/hosted-agents)
with the Responses protocol. Models come from your GitHub Copilot plan, so it needs
no Foundry model deployment.

### Triage

Ask it to `triage my emails`. It goes through the emails in Cosmos DB that have none
of these labels, newest first:

| Label | Meaning |
| --- | --- |
| `Action` | You need to review it and do something |
| `Info` | For information only |
| `Clean` | Advertising, marketing or spam that could be deleted |

As soon as it decides on an email, it adds the label through the Function App
(`POST /api/actions`): an Outlook category or a Gmail label, also saved in Cosmos DB.
No approval is asked, and nothing is moved or deleted. When unsure it picks `Action`
over `Info`, and `Info` over `Clean`. To have an email reviewed again, open or select it
and choose **Email agent** from the agent box, or remove its label. A new label replaces
the earlier triage label.

To check its work, open an email in the web app and choose its **JSON** tab,
or use `GET /api/data/items/email/<id>`. The [`agent` node](spec/README.md) holds the decision, the
reasoning, the label, the model, the time and the `sessionId` of the hosted agent
session that did the review. To read that session's logs, run
`azd ai agent monitor --session-id <sessionId>`; Foundry deletes a session after
30 days without use.

- It reviews every matching email unless you ask for fewer, and says how many remain.
  Each email is one model request from your Copilot plan.
- It runs only when you ask, unless [Telegram](#telegram) is connected: then the
  scheduled pull starts it for new emails.
- The mailbox must [allow changes](#changes-you-can-make).

Apart from adding these labels it only reads: it cannot send, move or delete mail,
and the Copilot shell, file and web tools are turned off. Each email is judged in a
session of its own, so one email cannot change the decision on another. Two things
to know before you deploy it:

- Email content that the agent reads is sent to GitHub Copilot.
- Anyone who may call agents in the Foundry project can ask it about your mail and
  start a triage.

It needs a
[fine-grained personal access token](https://github.com/settings/personal-access-tokens/new)
owned by your own account, with the **Copilot Requests** account permission.
Classic (`ghp_`) tokens do not work.

### Agent input

The web app sends the agent a JSON request as its `input`
([schema](spec/agent-input.schema.json)). The agent runs it as given, without asking
the model to interpret it, and replies with a JSON report. Any other input is chat.

```json
{
  "task": "triage",
  "filter": { "mailbox": "qkfang", "since": "2026-12-01", "unreadOnly": true },
  "limit": 20
}
```

`filter` sets the Cosmos DB search conditions, and every one given must match:

| Field | Matches emails |
| --- | --- |
| `ids` | With one of these item IDs |
| `mailbox` | In this mailbox |
| `search` | With this word or phrase in the subject, preview, body or sender |
| `since`, `before` | Received at or after, or before, this UTC date or time |
| `category` | With this category |
| `unreadOnly`, `flaggedOnly` | That are unread, or flagged |
| `unlabelledOnly` | Without a triage label. Defaults to `true`, or `false` with `ids` |

An empty `filter` matches all emails that have no triage label. An unknown field is
refused, so a typo cannot widen the search. `limit` is optional; without it, every
matching email is reviewed.

### Store the token

`deploy.ps1` creates the Key Vault `kv-myag` and lets the person in
`connectUserObjectId` manage its secrets. Add the token after the vault exists (a new
role can take a few minutes to apply):

```powershell
$token = Read-Host "GitHub token" -MaskInput
az keyvault secret set --vault-name kv-myag --name copilot-github-token --value $token --output none
```

Every agent workflow reads it as the service principal, which gets **Key Vault Secrets
User** when `10-infra` deploys the template. When the token expires, set the secret
again and run `40-email-agent`, `41-assistant-agent` and `42-spam-agent`.

### Run it on your computer

Needs Python 3.13 and `az login` as the person who deployed. In `src/email-agent`:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.template .env   # then add your token and the function keys
python main.py
```

In another terminal:

```powershell
(Invoke-RestMethod -Method Post http://localhost:8088/responses -ContentType application/json `
  -Body '{"input":"Triage my emails"}').output.content.text
```

Labels added this way are added in your real mailboxes. Tests run with
`python -m unittest discover -s test`.

With Python from the Microsoft Store, the Copilot runtime fails to load with
`LoadLibraryExW failed`. Set `$env:COPILOT_CLI_EXTRACT_DIR = "$env:TEMP\copilot-cli"`
before `python main.py`.

### Deploy it

The [`40-email-agent`, `41-assistant-agent` and `42-spam-agent` workflows](#deploy-with-github-actions)
do this, one for each agent. To deploy from your computer instead, install the
[Azure Developer CLI](https://learn.microsoft.com/en-us/azure/developer/azure-developer-cli/install-azd)
1.37+, then run from the repository root:

```powershell
azd extension install azure.ai.agents azure.ai.connections
azd auth login
.\deploy\publish-agent.ps1
azd ai agent invoke email-agent "Triage my emails"
```

Publish the Function App first. The script deploys all the agents, or one with
`-Agent email-agent`, `-Agent assistant-agent` or `-Agent spam-agent`. It reads the token
from Key Vault (or `$env:COPILOT_GITHUB_TOKEN`, if set), the `mailData` function key that
all agents read with, and each agent's own function keys
(`mailActions` for email, `mailProposals` and `mailMessages` for the assistant, `mailSpamLabels` for spam),
stores them in connections of the `proj-myag` Foundry project and deploys the agents. They
have no access to Cosmos DB. `azd`
also keeps them in `.azure/`, which Git ignores. The `mailActions` key allows any
change the web app can make, although the email agent only adds labels; the
[assistant](#assistant) gets only the `mailProposals` and `mailMessages` keys. To replace an expired token
or use another model (`$env:GITHUB_COPILOT_MODEL`), run the script again.

## Cosmos DB items

Every email and calendar event is one item. See [the schema](spec/README.md).

| Field | Value |
| --- | --- |
| `id` | Hash of the mailbox name, type and `sourceId` |
| `type` | `email` or `calendar` (the partition key) |
| `source` | `outlook`, `microsoft365` or `gmail` |
| `mailbox` | Name, provider and address of the mailbox |
| `sourceId` | The mail service's ID, which stays the same when mail moves folders |
| `dateTime` | When the email was received or the event starts (UTC) |
| `fetchedAt` | When the item was first saved |
| `updatedAt` | When its content last changed |
| `contentHash` | Used to detect changes |
| `data` | The email or event; email bodies are cut at 400,000 characters |
| `agent` | Only on emails the [email agent](#email-agent) labelled: its decision and reasoning |
| `tags` | The app's own [tags](#lists-and-grids), only when it has any. Pulls keep them |

A pull creates new items, rewrites changed ones and leaves the rest untouched.
A pull never deletes items, so an event removed in your calendar app stays in Cosmos DB,
with the category **Orphan** added to say it is no longer there. Only events that have not
ended are checked, as a pull does not read past ones. An event moved beyond the next 30 days
is updated, not marked, and one that reappears loses the label at the next pull. The Summary page
leaves orphans out. Delete an orphan to remove its record; nothing in the mailbox changes.
Deleting in the web app is a soft delete: the item moves from `events` to `archive`
(same partition key), with `itemId` (its old `id`), `archivedFrom` (the container it was
in) and `deletedAt` added. Tasks and emails leaving `spam` are archived the same way, including emails
marked **Not spam**; one saved in both containers has a copy of each. Each
deletion keeps its own record, and nothing removes them. On the Approvals tab, open a
delete action to see its archived record.
A failed pull can leave some items saved; the next pull completes them.

The `config` container holds one item per mailbox (`id` is its name, partition key
`/type` is `mailbox`), updated by every pull: `provider`, `address`,
`lastFetchedAt` (last successful pull), `lastAttemptAt`, `lastError`, and the
`emails` and `events` counts, and a `spam` object with the same for the last spam pull.
It also holds one item of type `account` for each mailbox:
`provider`, `clientId` and `addedAt`, the `address` if added from the Control plane, and
the `group` if it is in one.
The item `colors` of type `settings` holds the web app's [tag colors](#tag-colors).

The `chats` container holds the [assistant](#assistant) chats (partition key `/type` is
`chat`). Each has one item, with its `title` and the hosted session that continues it, and
one for each message (`chatId`, `position`), with the IDs of the actions it proposed.
Messages can quote your mail.

## Run the Function App locally

Start [Azurite](https://learn.microsoft.com/en-us/azure/storage/common/storage-use-azurite),
then in `src/func`:

```powershell
Copy-Item .\local.settings.example.json .\local.settings.json
$env:AzureWebJobsStorage = "UseDevelopmentStorage=true"
# The saved data is in Cosmos DB, read with your "az login".
$env:COSMOS_ENDPOINT = "https://cosmos-myag.documents.azure.com:443/"
$env:COSMOS_DATABASE = "myag"
$env:COSMOS_CONFIG_CONTAINER = "config"
$env:COSMOS_CONTAINER = "events"
$env:COSMOS_ACTIONS_CONTAINER = "actions"
$env:COSMOS_ARCHIVE_CONTAINER = "archive"
$env:COSMOS_SPAM_CONTAINER = "spam"
$env:COSMOS_CHATS_CONTAINER = "chats"
npm run connect -- qkfang
npm start
```

This needs the mailbox saved by its [register script](#mailboxes). Pulls and changes made
locally are saved to the deployed database, and changes are made in your real mailboxes. The
timers and the change feed trigger are off, so that your computer does not carry out queued
changes. An existing `local.settings.json` needs the `Disabled` settings of the example.

The local [MCP server](#mcp-server) is `http://localhost:7071/runtime/webhooks/mcp`, the
`my-agenda-local` server in `.vscode/mcp.json`, and needs no key. `npm test` in `src/func` or
`src/web` needs only `npm ci`.

## Good to know

- **Signing in again:** if you change your password, revoke access or leave the app
  stopped for months, that mailbox returns HTTP 409. Choose **Sign in** on the
  Control plane (for Gmail added by script, register it again under the same name).
- **Tokens:** the Key Vault `kv-myag` holds the sign-ins, which can read and
  change your mailboxes, and the email agent's GitHub token. The template gives the
  Function App, the person in `connectUserObjectId` and whoever deploys it, including
  the GitHub Actions service principal, access to all its secrets. Each refreshed
  sign-in adds a new version of the secret, and the vault keeps the older ones.
  Azurite stores sign-ins unencrypted on your computer.
- **Revoking access:** remove the app at
  <https://account.live.com/consent/Manage> (personal Microsoft),
  <https://myapps.microsoft.com> (work) or
  <https://myaccount.google.com/permissions> (Google).

References: [register an app](https://learn.microsoft.com/en-us/graph/auth-register-app-v2),
[authorization code flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow),
[immutable IDs](https://learn.microsoft.com/en-us/graph/outlook-immutable-id),
[Google sign-in for desktop apps](https://developers.google.com/identity/protocols/oauth2/native-app),
[App Service authentication](https://learn.microsoft.com/en-us/azure/app-service/overview-authentication-authorization).
