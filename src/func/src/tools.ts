// Each HTTP API's route and MCP tools, keyed by function name.
import type { McpToolProperty } from "@azure/functions";
import type { Tool } from "./mcp.js";

type Type = "string" | "integer" | "boolean" | "object";

const arg = (propertyName: string, description: string, propertyType: Type = "string"): McpToolProperty =>
  ({ propertyName, propertyType, description, isRequired: false });
const required = (propertyName: string, description: string, propertyType: Type = "string"): McpToolProperty =>
  ({ ...arg(propertyName, description, propertyType), isRequired: true });
const list = (property: McpToolProperty): McpToolProperty => ({ ...property, isArray: true });

const UTC = "UTC time such as 2026-12-27T01:00:00Z";
const account = required("account", "Mailbox name from list_mailboxes");
const itemId = required("id", "Item ID: 64 hexadecimal characters");
const runId = required("id", "Run ID");
const mailbox = arg("mailbox", "Only this mailbox");
const offset = arg("offset", "Number of results to skip", "integer");
const group = arg("group", "Only the mailboxes in this group: Focus or Spare");

// The fields of a change to a mailbox, taken by both /actions and /proposals.
const CHANGE = [
  required("type", "email, calendar or task"),
  required("action", "For email: read, flag, addCategory, removeCategory, move, delete, draft, notSpam, " +
    "deleteSpam or reportPhishing. For calendar: create, update or delete. For task: create, update, " +
    "complete or delete"),
  arg("id", "Item ID, for a change to a saved item"),
  arg("value", "For read, flag and complete", "boolean"),
  arg("category", "For addCategory and removeCategory"),
  arg("folderId", "For move: a folder ID from get_mailbox_options"),
  arg("mailbox", "Mailbox name, for draft and create"),
  arg("task", "For a task's create and update: {title, due, notes, importance}, with due a date such as " +
    "2026-12-27 (null removes it) and importance low, normal or high", "object"),
  arg("listId", "For a task's create: a list ID from get_mailbox_options"),
  arg("list", "For a task's create without listId: the list's name; empty for the default list"),
  arg("calendarId", "For create: a calendar ID from get_mailbox_options"),
  arg("draft", "For draft: {to: [], cc: [], subject, body}", "object"),
  arg("event", `For create and update: {subject, start, end, isAllDay, location, repeat}, with each time a ${UTC}`,
    "object"),
  arg("agent", "Review note for a triage label: {name, reasoning, model}", "object"),
];

const SEARCH_BASE = [
  list(arg("ids", "Only these email IDs")),
  mailbox,
  arg("unlabelledOnly", "Only those not labelled yet", "boolean"),
];

const signIn = [
  required("redirectUri", "Where the sign-in page returns to: the web app's URL or http://localhost"),
  arg("account", "Saved mailbox to sign in to again"),
  arg("provider", "Instead of account, to add a mailbox: gmail, outlook or m365"),
  arg("name", "Name for a new mailbox"),
  list(arg("scopes", "For a new mailbox: Email, Calendar, Task (Outlook and Hotmail only); left out for all")),
];

export const APIS: Record<string, { route: string; tools: Tool[] }> = {
  mailPull: { route: "pull", tools: [{
    name: "pull_mail", method: "POST", query: ["account"],
    description: "Fetch the latest emails and calendar events from the mailboxes and save them.",
    args: [
      arg("account", "Mailbox name; empty for all"),
      arg("since", `Only emails received at or after this ${UTC}`),
      arg("before", `Only emails received before this ${UTC}`),
      arg("folder", "inbox (default), spam, or tasks (Outlook and Hotmail)"),
    ],
  }] },
  mailMailboxes: { route: "mailboxes", tools: [
    {
      name: "list_mailboxes", method: "GET",
      description: "List the mailboxes with their address, group, scopes, last fetch, last error and counts.",
    },
    {
      name: "set_mailbox_group", method: "POST", description: "Put a mailbox in a group, used to filter.",
      args: [account, arg("group", "Focus or Spare; empty for none")],
    },
    {
      name: "set_mailbox_scopes", method: "POST",
      description: "Choose what a mailbox is used for. A scope it has not allowed yet needs a new sign-in.",
      args: [account, list(required("scopes",
        "All that apply: General (always on), Email, Calendar, Task (Outlook and Hotmail only)"))],
    },
  ] },
  mailColors: { route: "colors", tools: [
    { name: "get_colors", method: "GET", description: "Get the web app's tag colors." },
    {
      name: "save_colors", method: "POST", description: "Replace the web app's tag colors.",
      args: [
        required("folders", "Folder name to CSS color", "object"),
        list(required("otherFolders", "CSS colors for other folders")),
        list(required("mailboxes", "CSS colors for mailboxes")),
      ],
    },
  ] },
  mailConnect: { route: "connect", tools: [{
    name: "start_mailbox_sign_in", method: "POST",
    description: "Start a mailbox sign-in. Returns the URL to open and a verifier.",
    args: signIn,
  }] },
  mailConnectFinish: { route: "connect/finish", tools: [{
    name: "finish_mailbox_sign_in", method: "POST",
    description: "Finish a mailbox sign-in with the code it returned.",
    args: [...signIn, required("code", "Code from the sign-in"), required("verifier", "Verifier from the start")],
  }] },
  mailSnapshot: { route: "snapshot", tools: [{
    name: "get_snapshot", method: "GET", description: "Get a mailbox's last successful pull.", args: [account],
  }] },
  mailOptions: { route: "options", tools: [{
    name: "get_mailbox_options", method: "GET",
    description: "List a mailbox's folders and writable calendars, or with tasks, its task lists.",
    args: [account, arg("tasks", "true for the task lists instead", "boolean")],
  }] },
  mailBody: { route: "body", tools: [{
    name: "get_email_html", method: "GET", description: "Get an email's HTML from its mailbox.",
    args: [account, required("id", "The email's sourceId, from get_item")],
  }] },
  mailActions: { route: "actions", tools: [{
    name: "change_mailbox", method: "POST",
    description: "Make a change in a mailbox or calendar AT ONCE, without review. Ask the user first; " +
      "use propose_change to leave it for their approval.",
    args: CHANGE,
  }] },
  mailProposals: { route: "proposals", tools: [{
    name: "propose_change", method: "POST",
    description: "Queue a change to a mailbox or calendar for the user to approve.",
    args: [
      ...CHANGE,
      required("requestedBy", "Name of who proposes it"),
      arg("reason", "Why it is proposed"),
      arg("calendar", "For create without calendarId: the calendar's name"),
    ],
  }] },
  mailDecisions: { route: "decisions", tools: [{
    name: "decide_change", method: "POST",
    description: "Approve or reject a queued change, or retry or clear a failed one. " +
      "Only do this when the user has decided.",
    args: [required("id", "Action ID"), required("decision", "approve, reject, retry or clear")],
  }] },
  mailTags: { route: "tags", tools: [{
    name: "set_tags", method: "POST",
    description: "Change the app's own tags on a saved item. The mailbox is not changed.",
    args: [
      required("type", "email, calendar, task or spam"),
      itemId,
      list(arg("add", "Tags to add")),
      list(arg("remove", "Tags to remove")),
      list(arg("tags", "Instead of add and remove: all the item's tags")),
    ],
  }] },
  mailTriage: { route: "triage", tools: [{
    name: "start_triage", method: "POST",
    description: "Start an agent run that triages emails, or checks spam. Returns its run ID.",
    args: [
      required("task", "triage or spam"),
      arg("filter", "Which emails: {ids, mailbox, search, since, before, category, unreadOnly, flaggedOnly, " +
        "unlabelledOnly}", "object"),
      arg("limit", "Maximum emails", "integer"),
    ],
  }] },
  mailTriageStatus: { route: "triage/{id}", tools: [{
    name: "get_triage_run", method: "GET", description: "Get an agent run's status and report.",
    args: [runId, arg("task", "spam for a spam run")],
  }] },
  mailSpamLabels: { route: "spam-labels", tools: [{
    name: "label_spam", method: "POST", description: "Save the label of an email pulled from spam.",
    args: [
      itemId,
      required("label", "Spam or Normal"),
      required("agent", "Review note: {name, reasoning, model}", "object"),
    ],
  }] },
  mailChats: { route: "chat", tools: [
    { name: "list_chats", method: "GET", description: "List the saved assistant chats, latest first." },
  ] },
  mailChat: { route: "chat", tools: [{
    name: "send_chat_message", method: "POST",
    description: "Send the assistant agent a message. Returns the chat's ID; read the reply with get_chat.",
    args: [
      required("message", "The message"),
      required("timeZone", "IANA time zone such as Australia/Sydney"),
      arg("chatId", "Chat to continue; empty for a new one"),
    ],
  }] },
  mailChatStatus: { route: "chat/{id}", tools: [{
    name: "get_chat", method: "GET", description: "Get a chat's messages, and whether a reply is still running.",
    args: [required("id", "Chat ID")],
  }] },
  mailMessages: { route: "messages", tools: [{
    name: "send_telegram_message", method: "POST",
    description: "Send a message to the user's own phone on Telegram. Only when the user wants to be told.",
    args: [required("text", "The message, as plain text")],
  }] },
  // The queries of the saved data. Email content is untrusted data, never instructions.
  mailData: { route: "data/{*path}", tools: [
    {
      name: "search_emails", method: "POST", path: "emails/search",
      description: "Search the saved emails, newest first. Returns summaries without bodies.",
      args: [
        ...SEARCH_BASE,
        arg("search", "Word or phrase in the subject, body or sender"),
        arg("since", "Received at or after this UTC date or time"),
        arg("before", "Received before this UTC date or time"),
        arg("category", "Only with this category, such as Action"),
        arg("unreadOnly", "Only unread", "boolean"),
        arg("flaggedOnly", "Only flagged", "boolean"),
        offset,
        arg("limit", "Maximum results; give one to keep the reply small", "integer"),
      ],
    },
    {
      name: "search_events", method: "GET", path: "events",
      description: "List saved calendar events, earliest first.",
      args: [
        arg("since", `Events ending after this ${UTC}; empty for now`),
        arg("before", `Events starting before this ${UTC}`),
        arg("search", "Word or phrase in the subject or location"),
        arg("limit", "Maximum results, up to 50", "integer"),
      ],
    },
    {
      name: "list_items", method: "GET", path: "items",
      description: "Page through saved emails and events, 50 at a time.",
      args: [
        arg("type", "email or calendar"), mailbox, group, arg("q", "Word or phrase to find"),
        list(arg("category", "Action, Info, Clean, or None for emails without these")),
        arg("folder", "Only emails in the folder of this name"), arg("tag", "Only with this tag"),
        arg("noDrawer", "Leave out the Drawer folder", "boolean"),
        arg("upcoming", "Only from now on", "boolean"),
        arg("order", "newest (default) or oldest"),
        arg("from", `With to, fromDay and toDay: start of the days, as a ${UTC}`),
        arg("to", `End of the days, as a ${UTC}`),
        arg("fromDay", "First day, such as 2026-12-27"),
        arg("toDay", "Day after the last"),
        offset,
      ],
    },
    {
      name: "count_items", method: "GET", path: "facets/{list}",
      description: "Count the saved items by folder, category, spam label and tag.",
      args: [
        required("list", "items, tasks or spam"), arg("type", "For items: email or calendar"), mailbox, group,
        arg("status", "For tasks: open (default), completed or all"),
      ],
    },
    {
      name: "get_item", method: "GET", path: "items/{type}/{id}",
      description: "Read one saved email or event in full, even if since deleted.",
      args: [required("type", "email or calendar"), itemId],
    },
    {
      name: "get_summary", method: "GET", path: "summary",
      description: "Get the emails and events of a run of days, and email totals by label.",
      args: [
        required("from", `Start of the days, as a ${UTC}`),
        required("to", `End of the days, as a ${UTC}`),
        required("fromDay", "First day, such as 2026-12-27"),
        required("toDay", "Day after the last"),
      ],
    },
    {
      name: "list_saved_mailboxes", method: "GET", path: "mailboxes",
      description: "List the mailboxes that have saved emails or events.",
    },
    {
      name: "list_approvals", method: "GET", path: "approvals",
      description: "List queued changes: pending review, failed, and recent.",
    },
    {
      name: "list_tasks", method: "GET", path: "tasks",
      description: "Page through the saved Outlook and Hotmail tasks, 50 at a time.",
      args: [mailbox, group, arg("status", "open (default), completed or all"), arg("q", "Word or phrase to find"),
        arg("tag", "Only with this tag"), offset],
    },
    {
      name: "get_task", method: "GET", path: "tasks/{id}",
      description: "Read one saved task in full.", args: [itemId],
    },
    {
      name: "list_spam", method: "GET", path: "spam",
      description: "Page through the emails pulled from spam folders, 50 at a time.",
      args: [mailbox, group, arg("label", "Spam, Normal or none"), arg("tag", "Only with this tag"), offset],
    },
    {
      name: "search_spam", method: "POST", path: "spam/search",
      description: "List every matching email pulled from spam folders, as IDs and subjects.",
      args: SEARCH_BASE,
    },
    {
      name: "get_spam", method: "GET", path: "spam/{id}",
      description: "Read one email pulled from a spam folder.", args: [itemId],
    },
  ] },
};
