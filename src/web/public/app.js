// Mail content is untrusted, so it is only ever added as text. Its HTML is shown only in a sandboxed frame.
import { createCalendarView } from "./calendar.js";

const filters = document.querySelector("#filters");
const list = document.querySelector("#items");
const more = document.querySelector("#more");
const status = document.querySelector("#status");
const detail = document.querySelector("#detail");
const splitter = document.querySelector("#splitter");
const newEvent = document.querySelector("#new-event");
const agendaPage = document.querySelector("#agenda-page");
const agendaHeader = agendaPage.querySelector("header");
const listPane = document.querySelector("#list");
const calendarPane = document.querySelector("#calendar-view");
const calendarTabs = document.querySelector("#calendar-tabs");
const controlPage = document.querySelector("#control-page");
const controlStatus = document.querySelector("#control-status");
const signInStatus = document.querySelector("#signin-status");
const mailboxRows = document.querySelector("#mailbox-rows");
const pullButton = document.querySelector("#pull-button");
const pullMenu = document.querySelector("#menu-pull");
const pullRange = document.querySelector("#pull-range");
const addMailbox = document.querySelector("#add-mailbox");
const addForm = document.querySelector("#add-form");
const colorsEditor = document.querySelector("#colors-editor");
const colorsStatus = document.querySelector("#colors-status");
const folderColors = document.querySelector("#folder-colors");
const otherColors = document.querySelector("#other-colors");
const mailboxColors = document.querySelector("#mailbox-colors");
const addColor = document.querySelector("#add-color");
const saveColors = document.querySelector("#save-colors");
const discardColors = document.querySelector("#discard-colors");
const bulk = document.querySelector("#bulk");
const selectAll = document.querySelector("#select-all");
const selectedCount = document.querySelector("#selected-count");
const moveMenu = document.querySelector("#menu-move");
const bulkDelete = document.querySelector("#bulk-delete");
const bulkStatus = document.querySelector("#bulk-status");
const agentStatus = document.querySelector("#agent-status");
const categoryButton = document.querySelector("#category-filter");
const drawerButton = document.querySelector("#drawer-filter");
const categoryList = document.querySelector("#menu-category-filter");
const mailboxButton = document.querySelector("#mailbox-filter");
const mailboxList = document.querySelector("#menu-mailbox-filter");
const dateButton = document.querySelector("#date-filter");
const dateList = document.querySelector("#menu-date-filter");
const filterDates = document.querySelector("#filter-dates");
const toolbarFilters = document.querySelector(".toolbar-filters");
const displayList = document.querySelector("#menu-display");
const homePage = document.querySelector("#home-page");
const lastSignIn = document.querySelector("#last-sign-in");
const summaryPage = document.querySelector("#summary-page");
const summaryStatus = document.querySelector("#summary-status");
const summaryReport = document.querySelector("#summary-report");
const emailCounts = document.querySelector("#email-counts");
const eventCounts = document.querySelector("#event-counts");
const actionEmails = document.querySelector("#action-emails");
const allAction = document.querySelector("#all-action");
const comingEvents = document.querySelector("#coming-events");
const comingTitle = document.querySelector("#coming-title");
const summaryFilters = document.querySelector("#summary-filters");
const emailHeadings = document.querySelector("#email-headings");
const eventHeadings = document.querySelector("#event-headings");
const assistantPage = document.querySelector("#assistant-page");
const chatScroll = document.querySelector("#chat-scroll");
const chatLog = document.querySelector("#chat-log");
const chatHint = document.querySelector("#chat-hint");
const chatForm = document.querySelector("#chat-form");
const newChat = document.querySelector("#new-chat");
const chatList = document.querySelector("#chats");
const chatsStatus = document.querySelector("#chats-status");
const spamPage = document.querySelector("#spam-page");
const spamFilters = document.querySelector("#spam-filters");
const spamList = document.querySelector("#spam-items");
const spamMore = document.querySelector("#spam-more");
const spamStatus = document.querySelector("#spam-status");
const spamAgentStatus = document.querySelector("#spam-agent-status");
const spamDetail = document.querySelector("#spam-detail");
const spamSelectAll = document.querySelector("#spam-select-all");
const spamCheck = document.querySelector("#spam-check");
const spamNot = document.querySelector("#spam-not");
const spamReport = document.querySelector("#spam-report");
const spamDelete = document.querySelector("#spam-delete");
const tasksPage = document.querySelector("#tasks-page");
const taskFilters = document.querySelector("#task-filters");
const taskList = document.querySelector("#task-items");
const tasksMore = document.querySelector("#tasks-more");
const tasksStatus = document.querySelector("#tasks-status");
const taskDetail = document.querySelector("#task-detail");
const taskNew = document.querySelector("#task-new");
const tasksPull = document.querySelector("#tasks-pull");

// The saved chat open on the Assistant tab; null until a new one's first message is saved.
let chatId = null;
// Raised when another chat is opened, so late replies to the earlier one are not shown.
let chatRequest = 0;
let chatsRequest = 0;
let chatBusy = false;
// The changes proposed in the open chat, by action ID.
const chatCards = new Map();

const SUMMARY_LIST = 10;
let summaryRequest = 0;
let summaryTyping;
const POLL_EVERY = 3_000;
const POLL_FOR = 20 * 60_000;
const TRIAGE_LABELS = ["Action", "Info", "Clean"];
// What a mailbox can be grouped as. A filter offers a group as "group:Focus", which no mailbox is named.
const GROUPS = ["Focus", "Spare"];
const GROUP_PREFIX = "group:";
// What each choice in the agent menu runs, for the emails matching a filter.
const AGENTS = { email: runTriage };
// The agents that can work through a whole mailbox from the Control plane, and the task each one runs.
const MAILBOX_AGENTS = [
  { label: "Email agent", task: "triage", title: "Label the newest unlabelled emails Action, Info or Clean" },
  { label: "Spam agent", task: "spam", title: "Label the newest unchecked spam Spam or Normal" },
];
// The latest agent run started for each mailbox from this page.
const agentRuns = new Map();
let agentBusy = false;

// The items in the list, and the IDs ticked among them.
const items = new Map();
const selected = new Set();
let bulkBusy = false;
let folderChoices = "";
// The item last clicked, where a Shift-click range starts.
let anchor = null;
// The record open in the detail panel, unless it is being loaded or edited.
let shownId = null;
// The record the detail panel is for, also while it is being loaded or edited.
let openId = null;
// On a narrow screen the panel goes under its record's row in the list.
const narrow = matchMedia("(max-width: 720px)");
// Whether it belongs under a row, also while the list is being loaded again.
let underRow = false;
// Which sub tab of Calendar is chosen: the View or the List.
let calendarTab = "view";
const viewing = () => filters.elements.type.value === "calendar" && calendarTab === "view";
const approvalsPage = document.querySelector("#approvals-page");
const approvalsStatus = document.querySelector("#approvals-status");
const pendingActions = document.querySelector("#pending-actions");
const recentActions = document.querySelector("#recent-actions");
const failedSection = document.querySelector("#failed-section");
const failedActions = document.querySelector("#failed-actions");
const selectFailed = document.querySelector("#select-failed");
const retrySelected = document.querySelector("#retry-selected");
const clearSelected = document.querySelector("#clear-selected");
const actionDetail = document.querySelector("#action-detail");
const confirmDialog = document.querySelector("#confirm");
const pendingCount = document.querySelector("#pending-count");

let next = null;
let approvalsRequest = 0;
let failedEntries = [];
const selectedFailed = new Set();
let changingFailed = false;
let shownAction = null;
let actionRequest = 0;
let statuses = [];
let statusRequest = 0;
// The folder being pulled for each busy mailbox.
const pulling = new Map();
const pullErrors = new Map();
const spamErrors = new Map();
const taskErrors = new Map();
let listRequest = 0;
let detailRequest = 0;
let typing;
let mailboxes = [];
// The tag colors, as configured. Tags have none until these are read.
let colors = { folders: {}, otherFolders: [], mailboxes: [] };
let colorsRequest = 0;
// The colors as edited on the Control plane, and whether they differ from the saved ones.
let draft = null;
let colorsChanged = false;
const choices = new Map();

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, onClick, className) {
  const node = element("button", text, className);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

/** The cross at the top right of a side panel. */
function closeButton(onClick) {
  const node = button("×", onClick, "close");
  node.title = "Close";
  node.setAttribute("aria-label", "Close");
  return node;
}

/** Asks in a popup. True only if the action button is chosen; Cancel or Escape give false. */
function ask(message, verb = "Delete") {
  confirmDialog.querySelector("p").textContent = message;
  confirmDialog.querySelector("[value=ok]").textContent = verb;
  confirmDialog.returnValue = "";
  confirmDialog.showModal();
  return new Promise((resolve) => {
    confirmDialog.addEventListener("close", () => resolve(confirmDialog.returnValue === "ok"), { once: true });
  });
}

async function api(path, body) {
  const response = await fetch(path, body === undefined
    ? { headers: { Accept: "application/json" } }
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (response.status === 401) {
    // The session has ended, and reloading shows the login screen.
    location.reload();
    throw new Error("Signed out.");
  }
  const value = await response.json().catch(() => undefined);
  // A failed pull reports its reason per mailbox.
  if (!response.ok) throw new Error(value?.error ?? value?.accounts?.[0]?.error ?? `HTTP ${response.status}`);
  return value;
}

// Folders and calendars come from the mailbox itself, so they are read once per page.
function mailboxChoices(name) {
  if (!choices.has(name)) {
    const request = api(`/api/options?${new URLSearchParams({ mailbox: name })}`);
    request.catch(() => choices.delete(name));
    choices.set(name, request);
  }
  return choices.get(name);
}

// All-day events are dates, so they must not shift with the time zone.
function when(value, allDay) {
  return allDay
    ? new Date(value).toLocaleDateString(undefined, { dateStyle: "medium", timeZone: "UTC" })
    : new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

// An all-day event ends at the midnight after its last day.
function addDays(value, days) {
  return new Date(Date.parse(value) + days * 86_400_000).toISOString().slice(0, 19) + "Z";
}

function localInput(value) {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function person(value) {
  if (!value) return "";
  return value.name && value.name !== value.address ? `${value.name} <${value.address}>` : value.address ?? "";
}

/** An address without its domain, to save room in lists. Other text is left as it is. */
function shortAddress(text = "") {
  return /^\S+@\S+$/.test(text) ? text.slice(0, text.lastIndexOf("@")) : text;
}

/** A list entry's mailbox tag, in short. Pointing at it shows the whole address. */
function accountTag(item) {
  const full = item.mailbox.address || item.mailbox.name;
  const tag = element("span", shortAddress(full), "tag account");
  tag.title = full;
  tag.dataset.mailbox = item.mailbox.name;
  colorMailbox(tag);
  return tag;
}

/** The sender's name in a list, or a short address. Pointing at it shows the name and whole address. */
function senderName({ sender }) {
  const node = element("span", shortAddress(sender?.name || sender?.address), "from");
  node.title = person(sender);
  return node;
}

/** A list entry's folder tag, colored by the folder's name, wherever it is, as in Inbox/Desk. */
function folderTag(name) {
  const tag = element("span", name, "tag folder");
  tag.title = name;
  tag.dataset.folder = name.split("/").at(-1).toLowerCase();
  colorFolder(tag);
  return tag;
}

function paint(tag, color) {
  tag.style.backgroundColor = color ?? "";
  tag.classList.toggle("colored", Boolean(color));
}

// Folders without their own color get one worked out from the name, so it stays the same.
function colorFolder(tag) {
  const name = tag.dataset.folder;
  const others = colors.otherFolders;
  const sum = [...name].reduce((total, letter) => total + letter.codePointAt(0), 0);
  paint(tag, Object.hasOwn(colors.folders, name) ? colors.folders[name] : others[sum % others.length]);
}

// Each mailbox gets its own color, by its place among the mailbox names.
function mailboxColor(name) {
  const place = [...new Set(mailboxes.map((item) => item.name))].sort().indexOf(name);
  return colors.mailboxes[place % colors.mailboxes.length];
}

function colorMailbox(tag) {
  paint(tag, mailboxColor(tag.dataset.mailbox));
}

/** The groups that have one of these mailboxes, each as a filter's value and its name. */
function groupChoices(among) {
  return GROUPS.filter((group) => among.some((mailbox) => mailbox.group === group))
    .map((group) => [`${GROUP_PREFIX}${group}`, `${group} group`]);
}

/** The mailboxes a filter's choice takes in: one, those of a group, or with nothing chosen all. */
function chosenMailboxes(choice, among) {
  if (!choice) return among;
  return among.filter(({ name, group }) => choice === name || choice === `${GROUP_PREFIX}${group}`);
}

/** A filter form's query. A group is chosen in the mailbox list, but asked for by its own name. */
function filterQuery(form) {
  const query = new URLSearchParams(new FormData(form));
  const choice = query.get("mailbox");
  if (choice?.startsWith(GROUP_PREFIX)) {
    query.delete("mailbox");
    query.set("group", choice.slice(GROUP_PREFIX.length));
  }
  return query;
}

function row(item) {
  items.set(item.id, item);
  const entry = button(undefined, (event) => {
    if (event.shiftKey) {
      choose(item.id, true, true);
    } else if (event.ctrlKey || event.metaKey) {
      choose(item.id, !selected.has(item.id), false);
    } else {
      anchor = item.id;
      open(item);
    }
  }, item.type === "calendar" ? "item event" : item.isRead === false ? "item unread" : "item");
  entry.dataset.id = item.id;
  const account = accountTag(item);
  const meta = element("span", undefined, "meta");
  const tags = element("span", undefined, "tags");
  tags.append(
    ...(item.type === "email" ? [folderTag(item.folder?.name ?? "Inbox")] : []),
    account,
    ...(item.type === "email" ? [senderName(item)] : []),
    ...(item.categories ?? []).map((name) => element("span", name, "tag category")),
    ...(item.isFlagged ? [element("span", "⚑ Flagged", "flag")] : []),
  );
  meta.append(tags, element("time", when(item.dateTime, item.isAllDay)));
  const details = item.type === "email" ? ""
    : [item.calendar?.name, item.isCancelled ? "Cancelled" : ""].filter(Boolean).join(" · ");
  entry.append(meta, element("strong", item.subject || "(no subject)"),
    ...(details ? [element("span", details, "about")] : []));
  // An event's line cuts off what does not fit, so pointing at it shows the whole.
  if (item.type === "calendar") entry.title = [item.subject, details].filter(Boolean).join(" · ");
  const box = element("input");
  box.type = "checkbox";
  box.checked = selected.has(item.id);
  box.setAttribute("aria-label", `Select ${item.subject || "(no subject)"}`);
  box.addEventListener("click", (event) => choose(item.id, box.checked, event.shiftKey));
  const check = element("label", undefined, "check");
  check.append(box);
  const line = element("li");
  line.append(check, entry);
  return line;
}

/** Ticks or unticks a list's row, or with `from` every row from that one to it. */
function tick(container, chosen, id, checked, from) {
  const rows = [...container.querySelectorAll("[data-id]")];
  const ids = rows.map((node) => node.dataset.id);
  const to = ids.indexOf(id);
  let start = ids.indexOf(from);
  if (start < 0) start = to;
  for (const node of rows.slice(Math.min(start, to), Math.max(start, to) + 1)) {
    if (checked) chosen.add(node.dataset.id);
    else chosen.delete(node.dataset.id);
    node.parentElement.querySelector("input").checked = checked;
  }
}

/** Ticks or unticks one item, or with `range` every item from the last one clicked to it. */
function choose(id, checked, range) {
  tick(list, selected, id, checked, range ? anchor : null);
  anchor = id;
  renderBulk();
}

/** What a list's toolbar acts on: the ticked rows, or with none ticked the highlighted one. */
function targetIds(ticked, highlighted) {
  if (ticked.size) return [...ticked];
  return highlighted ? [highlighted] : [];
}

function highlightedRow(container) {
  return container.querySelector("[data-id][aria-current]")?.dataset.id;
}

function selection(type) {
  return targetIds(selected, highlightedRow(list))
    .map((id) => items.get(id)).filter((item) => item && (!type || item.type === type));
}

/**
 * Lists the folders that all these mailboxes have, matched by name, in a menu. Drawer, for emails
 * reviewed and to be kept, comes first and has the focus, so Enter chooses it. `move` is given
 * a function for the chosen folder's ID in each mailbox.
 */
function folderMenu(menu, mailboxNames, move) {
  const loading = element("span", "Loading folders…", "about");
  menu.replaceChildren(loading);
  return Promise.all(mailboxNames.map(mailboxChoices)).then((found) => {
    // The menu may have been filled for other mailboxes meanwhile.
    if (loading.parentNode !== menu) return;
    const where = mailboxNames.length > 1 ? "every selected mailbox" : "this mailbox";
    // Takes the folder to use in each mailbox, in the order of the names.
    const option = (label, folders) => button(label, () => {
      menu.hidePopover();
      move((mailbox) => folders[mailboxNames.indexOf(mailbox)].id);
    });
    // It may be inside another folder, as in Inbox/Drawer.
    const drawers = found.map(({ folders }) =>
      folders.find((folder) => folder.name.split("/").at(-1).toLowerCase() === "drawer"));
    const drawer = drawers.every(Boolean);
    let first = element("span", `No Drawer folder in ${where}`, "about");
    if (drawer) {
      first = option(mailboxNames.length > 1 ? "Drawer" : drawers[0].name, drawers);
      first.className = "default";
      first.autofocus = true;
    }
    const byName = found.map(({ folders }) => new Map(folders.map((folder) => [folder.name.toLowerCase(), folder])));
    const others = found[0].folders
      .filter((folder) => !drawer || folder !== drawers[0])
      .map((folder) => byName.map((folders) => folders.get(folder.name.toLowerCase())))
      .filter((matches) => matches.every(Boolean))
      .map((matches) => option(matches[0].name, matches));
    if (!drawer && !others.length) first.textContent = "These mailboxes have no folders in common";
    menu.replaceChildren(first, ...others);
    if (drawer && menu.matches(":popover-open")) first.focus();
  }).catch((error) => {
    if (loading.parentNode === menu) loading.textContent = `No folders: ${error.message}`;
    throw error;
  });
}

// Folders belong to a mailbox, so emails from several are offered only the folders they all have.
function renderFolders(emails) {
  const names = [...new Set(emails.map((item) => item.mailbox.name))].sort();
  // Mailbox names never contain "*".
  const wanted = names.join("*");
  if (wanted === folderChoices) return;
  folderChoices = wanted;
  if (!names.length) {
    moveMenu.replaceChildren();
    return;
  }
  folderMenu(moveMenu, names, (folderId) => bulkAct(selection("email"),
    (item) => [{ action: "move", folderId: folderId(item.mailbox.name) }])).catch(() => {
    // Asked for again at the next change of selection.
    if (folderChoices === wanted) folderChoices = undefined;
  });
}

function renderBulk() {
  const ticked = [...selected].filter((id) => items.has(id)).length;
  const emails = selection("email");
  selectAll.disabled = items.size === 0;
  selectAll.checked = ticked > 0 && ticked === items.size;
  selectAll.indeterminate = ticked > 0 && ticked < items.size;
  selectedCount.textContent = ticked ? `${ticked} selected` : "";
  for (const control of bulk.querySelectorAll("[data-action], .menu-button")) {
    control.disabled = bulkBusy || emails.length === 0;
  }
  bulkDelete.disabled = bulkBusy || selection().length === 0;
  // One agent run at a time, whether started from the toolbar or the open email.
  if (agentBusy) bulk.querySelector('[popovertarget="menu-agent"]').disabled = true;
  const recordAgent = detail.querySelector('[popovertarget="record-menu-agent"]');
  if (recordAgent) recordAgent.disabled = agentBusy;
  renderFolders(emails);
}

/** Checks an agent run until it is no longer working. */
async function followRun(run, path, late, params = {}) {
  const deadline = Date.now() + POLL_FOR;
  let errors = 0;
  while (run.status === "queued" || run.status === "in_progress") {
    if (Date.now() > deadline) throw new Error(late);
    await new Promise((resolve) => setTimeout(resolve, POLL_EVERY));
    try {
      run = await api(`${path}?${new URLSearchParams({ ...params, id: run.id })}`);
      errors = 0;
    } catch (error) {
      // One failed check must not lose sight of a run that is still going.
      if (++errors >= 3) throw error;
    }
  }
  return run;
}

/**
 * Starts a hosted agent session for the emails matching the filter, and waits for its report. The
 * task "triage" runs the email agent, and "spam" the spam agent.
 */
async function runAgent(task, filter) {
  const run = await followRun(await api("/api/control/triage", { task, filter }), "/api/control/triage",
    "The agent is still working. Reload later to see the labels.", { task });
  if (!run.report) throw new Error(run.error ?? "The agent run did not finish.");
  return run.report;
}

function runTriage(filter) {
  return runAgent("triage", filter);
}

function triageSummary({ matched, counts, failed, remaining, stopped }, who = "Agent") {
  if (!matched) return `${who}: no emails to review.`;
  const labels = Object.entries(counts).map(([label, count]) => `${count} ${label}`).join(", ");
  return [
    `${who}: ${labels}.`,
    remaining && `${remaining} not reviewed.`,
    failed.length && `${failed.length} failed: ${failed[0].error}`,
    stopped,
  ].filter(Boolean).join(" ");
}

/** Shows how the agent is doing in the toolbar, and on the open email if the agent has it. */
function agentSays(text, ids) {
  agentStatus.textContent = text;
  if (ids.includes(shownId)) detail.querySelector(".message").textContent = text;
}

async function processWithAgent(agent, ids) {
  if (agentBusy || ids.length === 0) return;
  agentBusy = true;
  renderBulk();
  agentSays(`Agent is processing ${ids.length} email(s)…`, ids);
  let summary;
  try {
    summary = triageSummary(await AGENTS[agent]({ ids }));
  } catch (error) {
    summary = `Agent: ${error.message}`;
  }
  agentSays(summary, ids);
  // Show the new labels, including any added before a failure.
  for (const id of ids.filter((each) => items.has(each) || each === shownId)) {
    try {
      const record = await api(`/api/items/email/${id}`);
      if (items.has(id)) replaceRow(record);
      if (id === shownId && !detail.hidden) show(record, summary);
    } catch {
      // The old labels stay until the list is reloaded.
    }
  }
  agentBusy = false;
  renderBulk();
}

async function processMailbox(name, { label, task }) {
  if (agentRuns.get(name)?.busy) return;
  agentRuns.set(name, { busy: true, text: `${label} is processing…` });
  renderMailboxes();
  try {
    const report = await runAgent(task, { mailbox: name, unlabelledOnly: true });
    agentRuns.set(name, { text: triageSummary(report, label), failed: report.failed?.length > 0 });
  } catch (error) {
    agentRuns.set(name, { text: `${label}: ${error.message}`, failed: true });
  }
  renderMailboxes();
  // Spam is kept apart, so the lists do not change.
  if (task === "triage") load();
}

/** The Email tab's agent button, with a menu of the agents that can work through one mailbox. */
function mailboxAgentMenu(name) {
  const menu = element("div", undefined, "options");
  menu.id = `mailbox-agent-${name}`;
  menu.popover = "auto";
  menu.append(...MAILBOX_AGENTS.map((agent) => {
    const option = button(agent.label, () => {
      menu.hidePopover();
      processMailbox(name, agent);
    });
    option.title = agent.title;
    return option;
  }));
  const trigger = bulk.querySelector('[popovertarget="menu-agent"]').cloneNode(true);
  trigger.setAttribute("popovertarget", menu.id);
  trigger.removeAttribute("data-only");
  trigger.setAttribute("aria-label", `Process ${name} with an agent`);
  trigger.disabled = Boolean(agentRuns.get(name)?.busy);
  return [trigger, menu];
}

/** A mailbox's own pull button, with the same menu as the one above the list. */
function mailboxPullMenu(mailbox) {
  const menu = pullMenu.cloneNode(true);
  menu.id = `mailbox-pull-${mailbox.name}`;
  menu.querySelector('[data-pull="tasks"]').disabled = mailbox.provider !== "outlook";
  for (const option of menu.querySelectorAll("button")) {
    option.addEventListener("click", () => {
      menu.hidePopover();
      pullChosen(option.dataset.pull, [mailbox]);
    });
  }
  const trigger = pullButton.cloneNode(true);
  trigger.removeAttribute("id");
  trigger.setAttribute("popovertarget", menu.id);
  trigger.setAttribute("aria-label", `Pull ${mailbox.name}`);
  trigger.disabled = pulling.has(mailbox.name);
  return [trigger, menu];
}

// Microsoft To Do tasks have their own list too.
let tasksNext = null;
let tasksRequest = 0;
let taskDetailRequest = 0;
let taskShown = null;
let tasksTyping;
// The mailboxes that have tasks.
let taskMailboxes = [];

const dueText = (due) => (due ? `Due ${when(`${due}T00:00:00Z`, true)}` : "");

function taskRecord({ mailbox, data }) {
  return [
    definitions([
      ["Mailbox", `${mailbox.name} (${mailbox.address})`], ["List", data.list?.name],
      ["Completed", data.isCompleted ? "Yes" : "No"], ["Due", data.due && when(`${data.due}T00:00:00Z`, true)],
      ["Importance", data.importance],
    ]),
    element("pre", data.body, "body"),
  ];
}

/** Sends a change to Microsoft To Do, then lists the tasks again. False if it failed. */
async function changeTask(body) {
  tasksStatus.textContent = "Saving…";
  try {
    const result = await api("/api/actions", { type: "task", ...body });
    await loadTasks();
    // Without a result, the change is still in the queue.
    if (!result.item && !result.deleted) tasksStatus.textContent = "Queued; it will be applied shortly.";
    return true;
  } catch (error) {
    tasksStatus.textContent = `Could not save: ${error.message}`;
    return false;
  }
}

function taskRow(item) {
  const entry = button(undefined, () => openTask(item.id), item.isCompleted ? "item completed" : "item");
  entry.dataset.id = item.id;
  if (item.id === taskShown) entry.setAttribute("aria-current", "true");
  const tags = element("span", undefined, "tags");
  tags.append(element("span", item.list?.name, "tag"), accountTag(item),
    ...(item.importance === "high" ? [element("span", "High importance", "flag")] : []));
  const meta = element("span", undefined, "meta");
  meta.append(tags, element("time", dueText(item.due)));
  entry.append(meta, element("strong", item.subject || "(no title)"),
    ...(item.preview ? [element("span", item.preview, "about")] : []));
  const box = element("input");
  box.type = "checkbox";
  box.checked = item.isCompleted;
  box.setAttribute("aria-label", `Completed: ${item.subject || "(no title)"}`);
  box.addEventListener("change", async () => {
    box.disabled = true;
    if (await changeTask({ action: "complete", id: item.id, value: box.checked })) return;
    box.checked = item.isCompleted;
    box.disabled = false;
  });
  const check = element("label", undefined, "check");
  check.append(box);
  const line = element("li");
  line.append(check, entry);
  return line;
}

async function loadTasks(offset = 0) {
  const request = ++tasksRequest;
  const query = filterQuery(taskFilters);
  query.set("offset", offset);
  tasksStatus.textContent = "Loading…";
  tasksMore.hidden = true;
  try {
    const page = await api(`/api/tasks?${query}`);
    if (request !== tasksRequest) return;
    if (offset === 0) taskList.replaceChildren();
    taskList.append(...page.items.map(taskRow));
    tasksNext = page.next;
    tasksMore.hidden = tasksNext === null;
    tasksStatus.textContent = taskList.children.length ? `${taskList.children.length} shown`
      : "No tasks here. Use Pull tasks to fetch them from an Outlook or Hotmail mailbox.";
  } catch (error) {
    if (request !== tasksRequest) return;
    tasksStatus.textContent = `Could not load: ${error.message}`;
  }
}

async function loadTaskMailboxes() {
  try {
    taskMailboxes = (await api("/api/control/mailboxes")).filter(({ provider }) => provider === "outlook");
  } catch (error) {
    tasksStatus.textContent = `Could not load mailboxes: ${error.message}`;
    return;
  }
  const select = taskFilters.elements.mailbox;
  const chosen = select.value;
  select.replaceChildren(new Option("All mailboxes", ""),
    ...groupChoices(taskMailboxes).map(([value, label]) => new Option(label, value)),
    ...taskMailboxes.map(({ name, address }) => new Option(`${name} (${address ?? "not signed in"})`, name)));
  select.value = chosen;
  if (select.selectedIndex < 0) select.value = "";
  taskNew.disabled = tasksPull.disabled = taskMailboxes.length === 0;
}

async function pullTasks() {
  const names = chosenMailboxes(taskFilters.elements.mailbox.value, taskMailboxes).map(({ name }) => name);
  tasksPull.disabled = true;
  tasksStatus.textContent = "Pulling…";
  for (const name of names) await pull(name, "tasks");
  await loadTasks();
  const failed = names.filter((name) => taskErrors.has(name));
  if (failed.length) {
    tasksStatus.textContent = failed.map((name) => `${name}: ${taskErrors.get(name)}`).join(" ");
  }
  tasksPull.disabled = false;
}

function closeTask() {
  taskDetailRequest++;
  taskShown = null;
  taskDetail.hidden = true;
  taskList.querySelector("[aria-current]")?.removeAttribute("aria-current");
}

/** The form for a saved task, or with no record for a new one. */
function taskForm(record) {
  const data = record?.data;
  const form = element("form");
  const title = element("input");
  Object.assign(title, { required: true, maxLength: 255, value: data?.subject ?? "" });
  const due = element("input");
  Object.assign(due, { type: "date", value: data?.due ?? "" });
  const importance = element("select");
  importance.append(new Option("Low", "low"), new Option("Normal", "normal"), new Option("High", "high"));
  importance.value = data?.importance ?? "normal";
  const notes = element("textarea");
  Object.assign(notes, { rows: 8, maxLength: 20_000, value: data?.body ?? "" });
  const mailbox = element("select");
  const list = element("select");
  if (!record) {
    mailbox.append(...taskMailboxes.map(({ name }) => new Option(name, name)));
    mailbox.value = chosenMailboxes(taskFilters.elements.mailbox.value, taskMailboxes)[0]?.name;
    const loadLists = async () => {
      const name = mailbox.value;
      // Until the lists arrive, or if they cannot be read, the task goes in the default list.
      list.replaceChildren(new Option("Default list", ""));
      try {
        const { lists } = await api(`/api/options?${new URLSearchParams({ mailbox: name, tasks: "true" })}`);
        if (mailbox.value === name) list.replaceChildren(...lists.map((each) => new Option(each.name, each.id)));
      } catch (error) {
        tasksStatus.textContent = `Could not load the task lists: ${error.message}`;
      }
    };
    mailbox.addEventListener("change", loadLists);
    loadLists();
    form.append(labelled("Mailbox", mailbox), labelled("List", list));
  }
  const buttons = element("div", undefined, "row");
  const save = element("button", record ? "Save" : "Create");
  buttons.append(save, button("Cancel", closeTask));
  if (record) {
    buttons.append(button("Delete", async () => {
      const name = data.subject || "(no title)";
      if (!await ask(`Delete "${name}"? It is removed from Microsoft To Do.`)) return;
      if (await changeTask({ action: "delete", id: record.id })) closeTask();
    }, "danger"));
  }
  form.append(labelled("Title", title), labelled("Due", due), labelled("Importance", importance),
    labelled("Notes", notes), buttons);
  form.addEventListener("submit", async (submit) => {
    submit.preventDefault();
    const task = { title: title.value, due: due.value || null, importance: importance.value, notes: notes.value };
    // Only what was changed is sent, so the rest stays as it is in To Do.
    if (record) {
      if (task.title === data.subject) delete task.title;
      if (task.due === (data.due ?? null)) delete task.due;
      if (task.importance === data.importance) delete task.importance;
      if (task.notes === data.body) delete task.notes;
      if (Object.keys(task).length === 0) return closeTask();
    }
    save.disabled = true;
    const change = record ? { action: "update", id: record.id, task }
      : { action: "create", mailbox: mailbox.value, ...(list.value && { listId: list.value }), task };
    if (await changeTask(change)) closeTask();
    else save.disabled = false;
  });
  return form;
}

function showTask(record) {
  taskDetail.hidden = false;
  taskDetail.replaceChildren(closeButton(closeTask), element("h2", record ? "Edit task" : "New task"),
    ...(record ? [element("p", `${record.mailbox.name} · ${record.data.list?.name}`, "about")] : []),
    taskForm(record));
  taskDetail.scrollTop = 0;
}

async function openTask(id) {
  const request = ++taskDetailRequest;
  taskShown = id;
  taskList.querySelector("[aria-current]")?.removeAttribute("aria-current");
  taskList.querySelector(`.item[data-id="${CSS.escape(id)}"]`)?.setAttribute("aria-current", "true");
  taskDetail.hidden = false;
  taskDetail.replaceChildren(element("p", "Loading…"));
  try {
    const record = await api(`/api/tasks/${id}`);
    if (request === taskDetailRequest) showTask(record);
  } catch (error) {
    if (request === taskDetailRequest) {
      taskDetail.replaceChildren(closeButton(closeTask), element("p", `Could not load: ${error.message}`));
    }
  }
}

// Spam is pulled apart from the agenda, so it has its own list, and is only ever shown as text.
const spamItems = new Map();
const spamSelected = new Set();
// The last spam email clicked, which Shift-click selects from.
let spamAnchor = null;
let spamNext = null;
let spamRequest = 0;
let spamDetailRequest = 0;
let spamShown = null;
let spamBusy = false;

function verdictTag(label) {
  return element("span", label ?? "Not checked", `tag verdict ${label?.toLowerCase() ?? ""}`);
}

// What can be done to emails in the spam folder, apart from checking them. Those with a question ask first.
const SPAM_CHANGES = {
  notSpam: {
    button: spamNot, label: "Not spam", busy: "Reporting as not spam…", done: "marked as not spam and moved to Inbox",
    failed: "not moved",
  },
  reportPhishing: {
    button: spamReport, label: "Report phishing", busy: "Reporting…", done: "reported and moved to Deleted Items",
    failed: "not reported",
    question: (what) => `Report ${what} to Microsoft as phishing? It also moves to Deleted Items.`,
  },
  deleteSpam: {
    button: spamDelete, label: "Delete", busy: "Deleting…", done: "deleted", failed: "not deleted",
    question: (what) => `Delete ${what}? It moves to Deleted Items or Trash.`,
  },
};

function spamTargets() {
  return targetIds(spamSelected, highlightedRow(spamList));
}

function renderSpamControls() {
  const ticked = spamSelected.size;
  spamSelectAll.disabled = spamItems.size === 0;
  spamSelectAll.checked = ticked > 0 && ticked === spamItems.size;
  spamSelectAll.indeterminate = ticked > 0 && ticked < spamItems.size;
  const chosen = spamTargets().length;
  spamCheck.textContent = chosen ? `Check ${chosen} with spam agent` : "Check new with spam agent";
  spamCheck.disabled = spamBusy;
  for (const { button: control, label } of Object.values(SPAM_CHANGES)) {
    control.textContent = chosen ? `${label} (${chosen})` : label;
    control.disabled = spamBusy || chosen === 0;
  }
}

function spamRow(item) {
  spamItems.set(item.id, item);
  const entry = button(undefined, (event) => {
    if (event.shiftKey) {
      chooseSpam(item.id, true, true);
    } else if (event.ctrlKey || event.metaKey) {
      chooseSpam(item.id, !spamSelected.has(item.id), false);
    } else {
      spamAnchor = item.id;
      openSpam(item.id);
    }
  }, "item");
  entry.dataset.id = item.id;
  const tags = element("span", undefined, "tags");
  tags.append(verdictTag(item.label), accountTag({ mailbox: item.mailbox, type: "email" }), senderName(item));
  const meta = element("span", undefined, "meta");
  meta.append(tags, element("time", when(item.dateTime)));
  entry.append(meta, element("strong", item.subject || "(no subject)"),
    ...(item.reason ? [element("span", item.reason, "about")] : []));
  if (item.id === spamShown) entry.setAttribute("aria-current", "true");
  const box = element("input");
  box.type = "checkbox";
  box.checked = spamSelected.has(item.id);
  box.setAttribute("aria-label", `Select ${item.subject || "(no subject)"}`);
  box.addEventListener("click", (event) => chooseSpam(item.id, box.checked, event.shiftKey));
  const check = element("label", undefined, "check");
  check.append(box);
  const line = element("li");
  line.append(check, entry);
  return line;
}

function chooseSpam(id, checked, range) {
  tick(spamList, spamSelected, id, checked, range ? spamAnchor : null);
  spamAnchor = id;
  renderSpamControls();
}

function renderSpamMailboxes() {
  const select = spamFilters.elements.mailbox;
  const chosen = select.value;
  select.replaceChildren(new Option("All mailboxes", ""),
    ...groupChoices(mailboxes).map(([value, label]) => new Option(label, value)),
    ...mailboxes.map(({ name, address }) => new Option(`${name} (${address})`, name)));
  select.value = chosen;
  if (select.selectedIndex < 0) select.value = "";
}

async function loadSpam(offset = 0) {
  const request = ++spamRequest;
  const query = filterQuery(spamFilters);
  query.set("offset", offset);
  spamStatus.textContent = "Loading…";
  spamMore.hidden = true;
  if (offset === 0) {
    spamItems.clear();
    spamList.replaceChildren();
    renderSpamControls();
  }
  try {
    const page = await api(`/api/spam?${query}`);
    if (request !== spamRequest) return;
    spamList.append(...page.items.map(spamRow));
    if (offset === 0) {
      for (const id of spamSelected) if (!spamItems.has(id)) spamSelected.delete(id);
    }
    spamNext = page.next;
    spamMore.hidden = spamNext === null;
    spamStatus.textContent = spamItems.size ? `${spamItems.size} shown`
      : "No spam here. Choose Spam in a pull menu on the Control plane to fetch some.";
  } catch (error) {
    if (request !== spamRequest) return;
    spamStatus.textContent = `Could not load: ${error.message}`;
  }
  renderSpamControls();
}

function closeSpam() {
  spamShown = null;
  spamDetail.hidden = true;
  spamList.querySelector("[aria-current]")?.removeAttribute("aria-current");
  renderSpamControls();
}

function showSpam(record) {
  const { data, agent } = record;
  const close = closeButton(closeSpam);
  const verdict = element("p");
  verdict.append(verdictTag(agent?.label), ...(agent ? [` ${agent.reasoning}`] : []));
  const move = button("Not spam", () => changeSpam("notSpam", [record.id], data.subject));
  move.title = "Report this email as not spam, and move it to your Inbox";
  const report = button("Report phishing", () => changeSpam("reportPhishing", [record.id], data.subject), "danger");
  report.title = "Report this email to Microsoft, and move it to Deleted Items";
  const remove = button("Delete", () => changeSpam("deleteSpam", [record.id], data.subject), "danger");
  remove.title = "Move this email to Deleted Items or Trash";
  const check = button("Check with spam agent", () => checkSpam([record.id]));
  const actions = element("div", undefined, "row");
  // Gmail has no way for an app to report phishing.
  actions.append(move, ...(record.mailbox.provider === "gmail" ? [] : [report]), remove, check);
  actions.querySelectorAll("button").forEach((node) => { node.disabled = spamBusy; });
  const head = definitions([
    ["Mailbox", `${record.mailbox.name} (${record.mailbox.address})`],
    ["From", person(data.from)],
    ["To", (data.to ?? []).map(person).join(", ")],
    ["Received", when(data.receivedAt)],
    ["Folder", data.folder?.name],
    ["Checked by", agent && [agent.name, agent.model, when(agent.decidedAt)].filter(Boolean).join(" · ")],
  ]);
  const parts = [close, element("h2", data.subject || "(no subject)"), verdict, actions, head];
  if (data.webLink?.startsWith("https://")) {
    const link = element("a", "Open in mailbox");
    link.href = data.webLink;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    parts.push(link);
  }
  parts.push(element("pre", data.body || data.preview || "", "body"));
  spamDetail.replaceChildren(...parts);
}

async function openSpam(id) {
  const request = ++spamDetailRequest;
  spamShown = id;
  spamList.querySelector("[aria-current]")?.removeAttribute("aria-current");
  spamList.querySelector(`[data-id="${CSS.escape(id)}"]`)?.setAttribute("aria-current", "true");
  renderSpamControls();
  spamDetail.hidden = false;
  spamDetail.replaceChildren(element("p", "Loading…"));
  try {
    const record = await api(`/api/spam/${id}`);
    if (request !== spamDetailRequest || spamShown !== id) return;
    showSpam(record);
  } catch (error) {
    if (request !== spamDetailRequest) return;
    spamDetail.replaceChildren(element("p", `Could not load: ${error.message}`));
  }
}

/** Keeps the Spam tab's buttons disabled while the agent checks emails or they are being moved. */
function holdSpam(message) {
  spamBusy = true;
  renderSpamControls();
  if (spamShown) spamDetail.querySelectorAll("button:not(.close)").forEach((node) => { node.disabled = true; });
  spamAgentStatus.textContent = message;
}

async function releaseSpam() {
  spamBusy = false;
  spamSelected.clear();
  // Show what changed, including anything done before a failure.
  await loadSpam();
  if (spamShown) openSpam(spamShown);
}

/** Has the spam agent label the given emails, or without any, the chosen mailboxes' unchecked ones. */
async function checkSpam(ids) {
  if (spamBusy) return;
  const choice = spamFilters.elements.mailbox.value;
  const group = choice.startsWith(GROUP_PREFIX);
  // A run takes one mailbox, so a group has one for each of its mailboxes.
  const names = group ? [...new Set(chosenMailboxes(choice, mailboxes).map(({ name }) => name))] : [choice];
  const runs = ids.length ? [{ ids }]
    : names.map((mailbox) => ({ ...(mailbox && { mailbox }), unlabelledOnly: true }));
  const said = [];
  holdSpam("Spam agent is checking…");
  try {
    for (const filter of runs) {
      said.push(triageSummary(await runAgent("spam", filter), (group && filter.mailbox) || "Agent"));
      spamAgentStatus.textContent = said.join(" ");
    }
  } catch (error) {
    spamAgentStatus.textContent = [...said, `Agent: ${error.message}`].join(" ");
  }
  await releaseSpam();
}

/** Moves, reports or deletes emails in their mailboxes, one at a time, so one failure does not stop the others. */
async function changeSpam(action, ids, subject = spamItems.get(ids[0])?.subject) {
  const change = SPAM_CHANGES[action];
  if (spamBusy) return;
  if (change.question) {
    const what = ids.length === 1 ? `"${subject || "(no subject)"}"` : `${ids.length} emails`;
    if (!await ask(change.question(what), change.label) || spamBusy) return;
  }
  holdSpam(change.busy);
  let done = 0;
  let queued = 0;
  const failures = [];
  const unreported = [];
  for (const id of ids) {
    try {
      const result = await api("/api/actions", { type: "email", action, id });
      if (result.action?.reportError) unreported.push(result.action.reportError);
      if (!result.item && !result.deleted) queued++;
      else {
        done++;
        if (spamShown === id) closeSpam();
      }
    } catch (error) {
      failures.push(error.message);
    }
  }
  spamAgentStatus.textContent = [
    done && `${done} ${change.done}.`,
    unreported.length && `${unreported.length} moved without being reported: ${unreported[0]}`,
    queued && `${queued} queued; it will be done shortly.`,
    failures.length && `${failures.length} ${change.failed}: ${failures[0]}`,
  ].filter(Boolean).join(" ");
  await releaseSpam();
  if (done) load();
}

function rowFor(id) {
  return list.querySelector(`[data-id="${CSS.escape(id)}"]`)?.parentElement;
}

/** Local midnight on the Monday of the week a time falls in. */
function weekStart(value) {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - (date.getDay() + 6) % 7);
  return date;
}

function weekName(start) {
  // Rounded, as a week with a clock change is not exactly seven days long.
  const ago = Math.round((weekStart(Date.now()) - start) / (7 * 86_400_000));
  if (ago === 0) return "This week";
  if (ago === 1) return "Last week";
  return `Week of ${start.toLocaleDateString(undefined, { dateStyle: "medium" })}`;
}

/** Puts a heading above each week's emails while the list is grouped by week. */
function groupList() {
  for (const heading of list.querySelectorAll(".group")) heading.remove();
  if (filters.elements.type.value !== "email" || !displayList.querySelector('[value="week"]').checked) return;
  let week;
  for (const line of [...list.children]) {
    const start = weekStart(items.get(line.querySelector("[data-id]").dataset.id).dateTime);
    if (start.getTime() === week) continue;
    week = start.getTime();
    const heading = element("li", undefined, "group");
    heading.append(element("h3", weekName(start)));
    line.before(heading);
  }
}

// The list holds a flattened copy of each record.
function replaceRow(record) {
  const old = rowFor(record.id);
  if (old) {
    const current = old.querySelector("[aria-current]");
    const { data, ...rest } = record;
    old.replaceWith(row({ ...rest, ...data, sender: data.from, endTime: data.end }));
    if (current) highlight(record.id);
    // The old row may have held the panel.
    placeDetail();
  }
  if (shownId === record.id && !detail.hidden) show(record);
}

function removeRow(id) {
  if (shownId === id) detail.hidden = true;
  selected.delete(id);
  if (!items.delete(id)) return;
  rowFor(id)?.remove();
  placeDetail();
  groupList();
  // The following page starts one item earlier now.
  if (next !== null) next--;
  status.textContent = items.size ? `${items.size} shown` : "Nothing found.";
}

/** An email has one triage label, so choosing one removes the others. "" removes them all. */
function categoryChanges(item, category) {
  const others = (item.categories ?? []).filter((name) => name.toLowerCase() !== category.toLowerCase() &&
    TRIAGE_LABELS.some((label) => label.toLowerCase() === name.toLowerCase()));
  return [
    ...(category ? [{ action: "addCategory", category }] : []),
    ...others.map((name) => ({ action: "removeCategory", category: name })),
  ];
}

/** Sends each target's changes in turn, so one failure does not stop the others. */
async function bulkAct(targets, change) {
  if (bulkBusy || targets.length === 0) return;
  bulkBusy = true;
  renderBulk();
  const failures = [];
  let queued = 0;
  for (const [index, target] of targets.entries()) {
    const { id, type } = target;
    bulkStatus.textContent = `Saving ${index + 1} of ${targets.length}…`;
    try {
      let waiting = false;
      for (const each of typeof change === "function" ? change(target) : [change]) {
        const result = await api("/api/actions", { type, id, ...each });
        if (result.item) replaceRow(result.item);
        else if (result.deleted) removeRow(id);
        else waiting = true;
      }
      if (waiting) queued++;
    } catch (error) {
      failures.push(error.message);
    }
  }
  bulkBusy = false;
  const done = targets.length - failures.length - queued;
  bulkStatus.textContent = [
    done && `${done} done.`,
    queued && `${queued} queued; will be applied shortly.`,
    failures.length && `${failures.length} failed: ${failures[0]}`,
  ].filter(Boolean).join(" ");
  renderBulk();
}

function highlight(id) {
  list.querySelector("[aria-current]")?.removeAttribute("aria-current");
  list.querySelector(`[data-id="${CSS.escape(id ?? "")}"]`)?.setAttribute("aria-current", "true");
  calendarView.highlight(id);
  renderBulk();
}

/**
 * Puts the open record's panel under its row on a narrow screen, and otherwise beside the list,
 * which is also where it goes when the list has no row for the record or the calendar is shown.
 */
function placeDetail() {
  const line = narrow.matches && !viewing() && openId && rowFor(openId);
  underRow = Boolean(line);
  if (line) {
    if (detail.parentElement !== line) line.append(detail);
  } else if (splitter.nextElementSibling !== detail) {
    splitter.after(detail);
  }
}

/** Brings the row holding the panel, or above the calendar the panel itself, to the top of the screen. */
function scrollToDetail() {
  if (detail.hidden) return;
  if (list.contains(detail)) detail.parentElement.scrollIntoView();
  else if (narrow.matches && viewing()) detail.scrollIntoView();
}

/** Shows the calendar in place of the filters and list on the View sub tab. */
function showLayout() {
  const view = viewing();
  agendaPage.classList.toggle("viewing", view);
  agendaHeader.hidden = view;
  listPane.hidden = view;
  calendarPane.hidden = !view;
  for (const tab of calendarTabs.children) tab.setAttribute("aria-selected", tab.dataset.tab === calendarTab);
}

/** Every event on the days from one up to another, a page at a time. */
async function eventsBetween(from, to) {
  const found = [];
  for (let offset = 0; offset !== null;) {
    const page = await api(`/api/items?${new URLSearchParams({ type: "calendar", offset, ...rangeQuery(from, to) })}`);
    found.push(...page.items);
    offset = page.next;
  }
  return found;
}

async function load(offset = 0) {
  const request = ++listRequest;
  // The calendar shows the same events, so it is read again whenever the list starts over.
  if (offset === 0 && viewing()) calendarView.load();
  const query = filterQuery(filters);
  query.set("offset", offset);
  // Emails are looked back over, and events ahead.
  const days = chosenDays(filters, filters.elements.type.value === "calendar");
  if (days) for (const [name, value] of Object.entries(rangeQuery(...days))) query.set(name, value);
  status.textContent = "Loading…";
  more.hidden = true;
  if (offset === 0) {
    items.clear();
    // Taken out before the rows go.
    if (list.contains(detail)) splitter.after(detail);
    list.replaceChildren();
    renderBulk();
  }
  try {
    const page = await api(`/api/items?${query}`);
    if (request !== listRequest) return;
    list.append(...page.items.map(row));
    groupList();
    const wasUnderRow = underRow;
    placeDetail();
    if (wasUnderRow && narrow.matches && !underRow) {
      // Its row has gone, so the record closes with it.
      detailRequest++;
      shownId = null;
      detail.hidden = true;
    } else if (!wasUnderRow) {
      scrollToDetail();
    }
    // The rows are new, so the open record's is highlighted again.
    if (!detail.hidden) highlight(openId);
    if (offset === 0) {
      for (const id of selected) if (!items.has(id)) selected.delete(id);
    }
    renderBulk();
    next = page.next;
    more.hidden = next === null;
    status.textContent = items.size ? `${items.size} shown` : "Nothing found.";
  } catch (error) {
    if (request !== listRequest) return;
    status.textContent = `Could not load: ${error.message}`;
  }
}

/**
 * Runs one change, or several in turn, keeping the controls disabled so none is sent twice.
 */
async function act(body, done) {
  const request = detailRequest;
  const message = detail.querySelector(".message");
  const controls = [...detail.querySelectorAll("button, input, select")].filter((node) => !node.disabled);
  controls.forEach((node) => { node.disabled = true; });
  message.textContent = "Saving…";
  let applied;
  try {
    let queued = false;
    for (const each of [body].flat()) {
      const result = await api("/api/actions", each);
      if (result.item || result.deleted) applied = result;
      else queued = true;
    }
    await load();
    // Another record may have been opened meanwhile.
    if (request !== detailRequest) return;
    // Without a result, the change is still in the queue.
    if (queued) message.textContent = "Queued; it will be applied shortly.";
    else done(applied);
  } catch (error) {
    // Show what did change before the failure.
    if (applied?.item) {
      await load();
      if (request === detailRequest) show(applied.item, error.message);
      return;
    }
    message.textContent = error.message;
    controls.forEach((node) => { node.disabled = false; });
  }
}

const saved = ({ item }) => show(item, "Saved.");

/** A copy of one of the toolbar's icon menus, for the open record. */
function recordMenu(name, choose) {
  const trigger = bulk.querySelector(`[popovertarget="menu-${name}"]`).cloneNode(true);
  const menu = bulk.querySelector(`#menu-${name}`).cloneNode(true);
  menu.id = `record-menu-${name}`;
  trigger.setAttribute("popovertarget", menu.id);
  trigger.removeAttribute("data-only");
  trigger.disabled = false;
  for (const option of menu.querySelectorAll("button")) {
    option.disabled = false;
    option.addEventListener("click", () => {
      menu.hidePopover();
      choose(option.dataset.value);
    });
  }
  return [trigger, menu];
}

/** A copy of the toolbar's delete button, for the open record. */
function deleteButton(onClick) {
  const node = bulkDelete.cloneNode(true);
  node.removeAttribute("id");
  node.disabled = false;
  node.addEventListener("click", onClick);
  return node;
}

function emailActions(record) {
  const { id, data } = record;
  const change = (action, fields) => act({ type: "email", action, id, ...fields }, saved);
  const panel = element("section", undefined, "actions");

  const move = recordMenu("move");
  // The menu itself says why there are no folders.
  folderMenu(move[1], [record.mailbox.name],
    (folderId) => change("move", { folderId: folderId(record.mailbox.name) })).catch(() => {});

  const agent = recordMenu("agent", (value) => processWithAgent(value, [id]));
  agent[0].disabled = agentBusy;
  const flag = recordMenu("flag", (value) => change("flag", { value: value === "true" }));
  if (data.isFlagged) flag[0].classList.add("flag");

  const toolbar = element("div", undefined, "row");
  toolbar.append(
    ...agent,
    ...recordMenu("read", (value) => change("read", { value: value === "true" })),
    ...flag,
    ...recordMenu("category", (value) => {
      const changes = categoryChanges(data, value).map((each) => ({ type: "email", id, ...each }));
      if (changes.length) act(changes, saved);
    }),
    ...move,
    deleteButton(async () => {
      if (!await ask(`Delete "${data.subject || "(no subject)"}"? It moves to Deleted Items or Trash.`)) return;
      act({ type: "email", action: "delete", id }, () => {
        detail.hidden = true;
      });
    }),
  );

  const categories = element("div", undefined, "row");
  for (const name of data.categories ?? []) {
    const chip = button(`${name} ×`, () => change("removeCategory", { category: name }), "tag category");
    chip.title = `Remove category ${name}`;
    categories.append(chip);
  }

  panel.append(toolbar, categories);
  return panel;
}

/** A saved event that a pull found has gone from its calendar. */
function isOrphan({ categories }) {
  return Boolean(categories?.includes("Orphan"));
}

function calendarActions(record) {
  const panel = element("section", undefined, "actions row");
  const orphan = isOrphan(record.data);
  const remove = deleteButton(async () => {
    const name = `"${record.data.subject || "(no subject)"}"`;
    const scope = record.data.seriesMasterId ? " Only this occurrence of the series is deleted." : "";
    const question = orphan
      ? `Delete the saved record of ${name}? It is no longer in your calendar.`
      : `Delete ${name} from your calendar?${scope}`;
    if (!await ask(question)) return;
    act({ type: "calendar", action: "delete", id: record.id }, () => {
      detail.hidden = true;
    });
  });
  if (orphan) {
    panel.append(remove, element("span", "Orphan", "tag category"),
      element("span", "No longer in your calendar.", "about"));
  } else {
    panel.append(button("Edit", () => eventForm(record)), remove);
  }
  return panel;
}

function labelled(text, control) {
  const label = element("label", text, "field");
  label.append(control);
  return label;
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const WEEKS = ["first", "second", "third", "fourth", "last"];
// Sets of days that "the last ... of the month" can pick from, as Outlook names them.
const DAY_SETS = { day: WEEKDAYS, weekday: WEEKDAYS.slice(1, 6), "weekend day": ["sunday", "saturday"] };
const capitalized = (text) => text[0].toUpperCase() + text.slice(1);

/** The days of the month an event on this date can repeat on: its day number, or for example the last Friday. */
function monthChoices(date, every) {
  const [year, month, day] = date.split("-").map(Number);
  const weekdayOf = (number) => WEEKDAYS[new Date(Date.UTC(year, month - 1, number)).getUTCDay()];
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const name = new Date(Date.UTC(year, month - 1, 1)).toLocaleString(undefined, { month: "long", timeZone: "UTC" });
  const of = every === "year" ? ` of ${name}` : "";
  const choices = [{ label: every === "year" ? `${day} ${name}` : `Day ${day}`, value: {} }];
  const weekday = weekdayOf(day);
  for (const [label, days] of [[capitalized(weekday), [weekday]], ...Object.entries(DAY_SETS)]) {
    const matches = Array.from({ length }, (_, index) => index + 1).filter((each) => days.includes(weekdayOf(each)));
    const at = matches.indexOf(day);
    if (at < 0) continue;
    const add = (week) => choices.push({ label: `The ${week} ${label}${of}`, value: { week, days } });
    if (at < 4) add(WEEKS[at]);
    if (at === matches.length - 1) add("last");
  }
  return choices;
}

/** Outlook's repeat settings for a new event. "value" is undefined for an event that happens once. */
function repeatFields(start) {
  const select = (options) => {
    const control = element("select");
    control.append(...options.map(([value, label]) => new Option(label, value)));
    return control;
  };
  const number = (value) => {
    const control = element("input");
    Object.assign(control, { type: "number", min: 1, max: 999, value, required: true });
    return control;
  };
  const every = select([["", "Never"], ["day", "Daily"], ["week", "Weekly"], ["month", "Monthly"], ["year", "Yearly"]]);
  const interval = number(1);
  const days = WEEKDAYS.map((day) => {
    const box = element("input");
    box.type = "checkbox";
    box.value = day;
    return box;
  });
  const on = element("select");
  const ends = select([["", "Never"], ["until", "On a date"], ["count", "After a number of times"]]);
  const until = element("input");
  until.type = "date";
  until.required = true;
  const count = number(10);
  const section = element("div");
  let choices = [];
  let startDay;

  function update() {
    const date = start.value.slice(0, 10);
    const rows = [labelled("Repeat", every)];
    if (every.value && date) {
      rows.push(labelled(`Every how many ${every.value}s`, interval));
      if (every.value === "week") {
        // The event's own day is always one of them.
        const own = days[new Date(date).getUTCDay()];
        if (startDay !== own) {
          if (startDay) Object.assign(startDay, { checked: false, disabled: false });
          startDay = Object.assign(own, { checked: true, disabled: true });
        }
        const row = element("div", undefined, "row");
        row.append(...days.map((box) => {
          const label = element("label");
          label.append(box, ` ${capitalized(box.value).slice(0, 3)}`);
          return label;
        }));
        rows.push(row);
      } else if (every.value !== "day") {
        const chosen = on.selectedIndex;
        choices = monthChoices(date, every.value);
        on.replaceChildren(...choices.map((choice, index) => new Option(choice.label, index)));
        on.selectedIndex = Math.max(0, Math.min(chosen, choices.length - 1));
        rows.push(labelled("On", on));
      }
      rows.push(labelled("Repeat ends", ends));
      until.min = date;
      if (ends.value === "until") rows.push(labelled("Last date", until));
      if (ends.value === "count") rows.push(labelled("Number of times", count));
    }
    section.replaceChildren(...rows);
  }
  for (const control of [every, ends, start]) control.addEventListener("change", update);
  update();

  return {
    section,
    update,
    value() {
      if (!every.value) return undefined;
      return {
        every: every.value,
        interval: Number(interval.value),
        ...(every.value === "week" && { days: days.filter((box) => box.checked).map((box) => box.value) }),
        ...((every.value === "month" || every.value === "year") && choices[on.value].value),
        ...(ends.value === "until" && { until: until.value }),
        ...(ends.value === "count" && { count: Number(count.value) }),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      };
    },
  };
}

/** Edits the given event, or creates one, at the times of a slot clicked in the calendar. */
function eventForm(record, slot) {
  detailRequest++;
  shownId = null;
  detail.hidden = false;
  openId = record?.id ?? null;
  placeDetail();
  const data = record?.data;
  const given = data ?? slot;
  const form = element("form");
  const subject = element("input");
  subject.required = true;
  subject.maxLength = 255;
  subject.value = data?.subject ?? "";
  const location = element("input");
  location.maxLength = 255;
  location.value = data?.location ?? "";
  const allDay = element("input");
  allDay.type = "checkbox";
  allDay.checked = Boolean(given?.isAllDay);
  const start = element("input");
  const end = element("input");
  start.required = end.required = true;

  const now = new Date();
  now.setMinutes(0, 0, 0);
  const from = given?.start ?? new Date(now.getTime() + 3_600_000).toISOString();
  const to = given?.end ?? new Date(now.getTime() + 7_200_000).toISOString();
  const fill = (first, last, dates) => {
    start.type = end.type = dates ? "date" : "datetime-local";
    start.value = dates ? first.slice(0, 10) : localInput(first);
    end.value = dates ? last.slice(0, 10) : localInput(last);
  };
  if (given?.isAllDay) fill(from, addDays(to, -1), true);
  else fill(from, to, false);
  allDay.addEventListener("change", () => {
    const day = start.value.slice(0, 10) || localInput(now).slice(0, 10);
    const last = end.value.slice(0, 10) || day;
    start.type = end.type = allDay.checked ? "date" : "datetime-local";
    start.value = allDay.checked ? day : `${day}T09:00`;
    end.value = allDay.checked ? last : `${last}T10:00`;
  });

  const mailbox = element("select");
  const calendar = element("select");
  calendar.required = true;
  if (!record) {
    mailbox.append(...mailboxes.map((item) => new Option(`${item.name} (${item.address})`, item.name)));
    const fillCalendars = () => {
      const name = mailbox.value;
      calendar.replaceChildren(new Option("Loading calendars…", ""));
      mailboxChoices(name).then(({ calendars }) => {
        if (mailbox.value === name) calendar.replaceChildren(...calendars.map((item) => new Option(item.name, item.id)));
      }).catch((error) => calendar.replaceChildren(new Option(`No calendars: ${error.message}`, "")));
    };
    mailbox.addEventListener("change", fillCalendars);
    fillCalendars();
    form.append(labelled("Mailbox", mailbox), labelled("Calendar", calendar));
  }

  const buttons = element("div", undefined, "row");
  buttons.append(element("button", record ? "Save" : "Create"),
    button("Cancel", () => { if (record) show(record); else detail.hidden = true; }));
  form.append(labelled("Subject", subject), labelled("All day", allDay), labelled("Starts", start),
    labelled(allDay.checked ? "Last day" : "Ends", end), labelled("Location", location));
  // Only a new event can be made to repeat.
  const repeat = record ? undefined : repeatFields(start);
  if (repeat) form.append(repeat.section);
  form.append(buttons);
  allDay.addEventListener("change", () => {
    end.parentElement.firstChild.textContent = allDay.checked ? "Last day" : "Ends";
    repeat?.update();
  });

  form.addEventListener("submit", (submit) => {
    submit.preventDefault();
    const utc = (value) => new Date(value).toISOString().slice(0, 19) + "Z";
    const event = {
      subject: subject.value,
      location: location.value,
      isAllDay: allDay.checked,
      start: allDay.checked ? `${start.value}T00:00:00Z` : utc(start.value),
      end: allDay.checked ? addDays(`${end.value}T00:00:00Z`, 1) : utc(end.value),
    };
    const repeats = repeat?.value();
    if (repeats) event.repeat = repeats;
    act(record
      ? { type: "calendar", action: "update", id: record.id, event }
      : { type: "calendar", action: "create", mailbox: mailbox.value, calendarId: calendar.value, event }, saved);
  });

  const note = data?.seriesMasterId ? [element("p", "Changes apply to this occurrence only.", "about")] : [];
  detail.replaceChildren(element("h2", record ? "Edit event" : "New event"), ...note,
    element("p", "", "message"), form);
  detail.scrollTop = 0;
  scrollToDetail();
}

function fields(record) {
  const { data } = record;
  const rows = [
    ["Mailbox", `${record.mailbox.name} (${record.mailbox.address})`],
    ["Source", record.source],
    ["Type", record.type],
  ];
  if (record.type === "email") {
    rows.push(
      ["From", person(data.from)],
      ["To", (data.to ?? []).map(person).join(", ")],
      ["Cc", (data.cc ?? []).map(person).join(", ")],
      ["Received", when(data.receivedAt)],
      ["Folder", data.folder?.name],
      ["Read", data.isRead ? "Yes" : "No"],
      ["Attachments", data.hasAttachments ? "Yes" : "No"],
    );
  } else {
    rows.push(
      ["Starts", when(data.start, data.isAllDay)],
      ["Ends", data.isAllDay ? when(addDays(data.end, -1), true) : when(data.end)],
      ["All day", data.isAllDay ? "Yes" : "No"],
      ["Location", data.location],
      ["Organizer", person(data.organizer)],
      ["Calendar", data.calendar?.name],
      ["Show as", data.showAs],
      ["Response", data.response],
      ["Cancelled", data.isCancelled ? "Yes" : "No"],
    );
  }
  rows.push(["First fetched", when(record.fetchedAt)], ["Last changed", when(record.updatedAt)]);
  return definitions(rows);
}

function definitions(rows) {
  const table = element("dl");
  for (const [name, value] of rows) {
    if (value) table.append(element("dt", name), element("dd", value));
  }
  return table;
}

/** The whole saved record, below any controls, in tabs: an email's content first, and the JSON last. */
function recordDetails(record) {
  const head = [fields(record)];
  if (record.data.webLink?.startsWith("https://")) {
    const link = element("a", "Open in mailbox");
    link.href = record.data.webLink;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    head.push(link);
  }
  return tabs([
    ...(record.type === "email"
      ? [["Content", () => emailBody(record)], ["Head", () => head]]
      : [["Details", () => head]]),
    ["JSON", () => [element("pre", JSON.stringify(record, null, 2))]],
  ]);
}

/** A tab bar and its panels, the first one open. Each panel is only filled when first opened. */
function tabs(entries) {
  const bar = element("div", undefined, "tabs");
  bar.setAttribute("role", "tablist");
  const made = entries.map(([name, content]) => {
    const panel = element("div");
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-label", name);
    const tab = button(name, () => select(tab));
    tab.setAttribute("role", "tab");
    return { tab, panel, content };
  });
  function select(chosen) {
    for (const { tab, panel, content } of made) {
      tab.setAttribute("aria-selected", tab === chosen);
      panel.hidden = tab !== chosen;
      if (tab === chosen && !panel.hasChildNodes()) panel.append(...content());
    }
  }
  bar.append(...made.map(({ tab }) => tab));
  select(made[0].tab);
  return [bar, ...made.map(({ panel }) => panel)];
}

/** The saved text, replaced by the email's HTML from the mailbox when it has any, with a bar while that loads. */
function emailBody(record) {
  const loading = element("progress", undefined, "loading");
  loading.setAttribute("aria-label", "Loading the formatted email");
  const text = element("pre", record.data.body || record.data.preview || "", "body");
  const frame = element("iframe", undefined, "rich-body");
  // Without allow-scripts the sender's code never runs; the same origin lets this page size the frame.
  frame.setAttribute("sandbox", "allow-same-origin allow-popups allow-popups-to-escape-sandbox");
  frame.title = "Email body";
  frame.src = `/api/items/email/${record.id}/html`;
  // The frame's load event waits for the images too, so also watch for the HTML itself.
  const watch = setInterval(reveal, 100);
  // The page last prepared. The frame loads a new one each time the panel is moved.
  let prepared;
  function done() {
    clearInterval(watch);
    loading.remove();
  }
  function reveal() {
    // Another record replaced this one.
    if (!frame.isConnected) return done();
    const page = frame.contentDocument;
    // Still the blank page, or the HTML is still arriving.
    if (!page || page === prepared || page.readyState === "loading" ||
      !page.querySelector('meta[name="rich-email"]')) return;
    prepared = page;
    done();
    for (const link of page.querySelectorAll("a[href], area[href]")) {
      link.target = link.getAttribute("href").startsWith("#") ? "_self" : "_blank";
      link.rel = "noopener noreferrer";
    }
    text.remove();
    frame.classList.add("shown");
    const root = page.documentElement;
    // A wide email scrolls sideways, and its scrollbar needs room.
    new ResizeObserver(() => {
      frame.style.height = `${root.offsetHeight + (root.scrollWidth > root.clientWidth ? 20 : 0)}px`;
    }).observe(root);
  }
  frame.addEventListener("load", () => {
    reveal();
    // There is no HTML to show, so the text is shown.
    if (prepared !== frame.contentDocument) {
      done();
      frame.replaceWith(text);
    }
  });
  return [loading, text, frame];
}

function json(title, value) {
  const raw = element("details");
  raw.append(element("summary", title), element("pre", JSON.stringify(value, null, 2)));
  return raw;
}

function show(record, message = "") {
  detailRequest++;
  shownId = record.id;
  openId = record.id;
  detail.hidden = false;
  highlight(record.id);
  // Placed before it is filled, as moving an email's frame loads it again.
  placeDetail();
  detail.replaceChildren(
    closeButton(() => { detail.hidden = true; }),
    element("h2", record.data.subject || "(no subject)"),
    record.type === "email" ? emailActions(record) : calendarActions(record),
    element("p", message, "message"),
    ...recordDetails(record),
  );
  detail.scrollTop = 0;
}

async function open(item) {
  const request = ++detailRequest;
  shownId = null;
  openId = item.id;
  highlight(item.id);
  detail.hidden = false;
  detail.replaceChildren(element("p", "Loading…"));
  placeDetail();
  scrollToDetail();
  try {
    const record = await api(`/api/items/${item.type}/${item.id}`);
    if (request !== detailRequest) return;
    show(record);
    scrollToDetail();
  } catch (error) {
    if (request !== detailRequest) return;
    detail.replaceChildren(element("p", `Could not load: ${error.message}`));
  }
}

/** Saves a mailbox's group, which the lists' mailbox filters then offer. */
async function saveGroup(name, group) {
  controlStatus.textContent = "";
  try {
    await api("/api/control/group", { account: name, group });
  } catch (error) {
    controlStatus.textContent = `Could not set the group of ${name}: ${error.message}`;
    // Shows the saved group again.
    renderMailboxes();
    return;
  }
  // The row already shows it, so it is not drawn again and keeps the focus.
  statuses = statuses.map((each) => (each.name === name ? { ...each, group: group || undefined } : each));
  // The Tasks filter may be on a group that is now empty.
  loadTaskMailboxes();
  await loadMailboxes();
  load();
}

function groupCell(name, group) {
  const select = element("select");
  select.append(new Option("No group", ""), ...GROUPS.map((each) => new Option(each, each)));
  select.value = group ?? "";
  select.setAttribute("aria-label", `Group of ${name}`);
  select.addEventListener("change", () => saveGroup(name, select.value));
  const cell = element("td");
  cell.dataset.label = "Group";
  cell.append(select);
  return cell;
}

function mailboxRow({ name, address, provider, group, lastFetchedAt, lastError, emails, events, spam, tasks }) {
  const account = element("td");
  account.append(element("strong", address || name),
    element("span", [address ? name : "", provider].filter(Boolean).join(" · "), "about"));

  const fetched = element("td", lastFetchedAt ? when(lastFetchedAt) : "Never");
  fetched.dataset.label = "Last fetched";

  const running = pulling.get(name);
  const failure = pullErrors.get(name) ?? lastError;
  const state = running === "inbox" ? "Pulling…"
    : failure ? failure
    : lastFetchedAt ? `OK · ${emails ?? 0} emails, ${events ?? 0} events` : "Not pulled yet";
  const result = element("td", state, failure && running !== "inbox" ? "failed" : undefined);
  result.dataset.label = "Status";
  const spamFailure = spamErrors.get(name) ?? spam?.lastError;
  const spamState = running === "spam" ? "Pulling…"
    : spamFailure ? spamFailure
    : spam?.lastFetchedAt ? `${spam.emails ?? 0} emails, pulled ${when(spam.lastFetchedAt)}` : "";
  if (spamState) {
    result.append(element("span", `Spam: ${spamState}`, spamFailure && running !== "spam" ? "about failed" : "about"));
  }
  const taskFailure = taskErrors.get(name) ?? tasks?.lastError;
  const taskState = running === "tasks" ? "Pulling…"
    : taskFailure ? taskFailure
    : tasks?.lastFetchedAt ? `${tasks.count ?? 0} tasks, pulled ${when(tasks.lastFetchedAt)}` : "";
  if (taskState) {
    result.append(element("span", `Tasks: ${taskState}`, taskFailure && running !== "tasks" ? "about failed" : "about"));
  }
  const agent = agentRuns.get(name);
  if (agent) result.append(element("span", agent.text, agent.failed ? "about failed" : "about"));

  const action = element("td");
  const buttons = element("div", undefined, "row");
  buttons.append(...mailboxPullMenu({ name, provider }), ...mailboxAgentMenu(name));
  const connect = button("Sign in", () => signIn({ account: name }));
  connect.title = "Sign in to this mailbox, or renew its sign-in";
  connect.setAttribute("aria-label", `Sign in to ${name}`);
  buttons.append(connect);
  action.append(buttons);

  const line = element("tr");
  line.append(account, groupCell(name, group), fetched, result, action);
  return line;
}

function renderMailboxes() {
  mailboxRows.replaceChildren(...statuses.map(mailboxRow));
  pullButton.disabled = pulling.size > 0 || statuses.length === 0;
  pullMenu.querySelector('[data-pull="tasks"]').disabled = !statuses.some(({ provider }) => provider === "outlook");
}

async function loadStatuses() {
  const request = ++statusRequest;
  controlStatus.textContent = statuses.length ? "" : "Loading…";
  try {
    const value = await api("/api/control/mailboxes");
    if (request !== statusRequest) return;
    statuses = value;
    controlStatus.textContent = statuses.length ? "" : "No mailboxes.";
  } catch (error) {
    if (request !== statusRequest) return;
    controlStatus.textContent = `Could not load mailboxes: ${error.message}`;
  }
  renderMailboxes();
}

/**
 * Goes to Microsoft's or Google's sign-in page, which returns here with a code. The target is {account} for a
 * listed mailbox, or {provider, name} to connect a new one.
 */
async function signIn(target) {
  // The app is only registered for localhost, not 127.0.0.1.
  if (location.hostname === "127.0.0.1") {
    signInStatus.textContent = `To sign in, open this page as http://localhost:${location.port} instead.`;
    return;
  }
  const label = target.account ?? "the new mailbox";
  signInStatus.textContent = `Opening the sign-in for ${label}…`;
  try {
    const redirectUri = `${location.origin}/`;
    const { url, state, verifier } = await api("/api/control/connect", { ...target, redirectUri });
    // Kept by this tab only, so no other page can finish the sign-in.
    sessionStorage.setItem("signIn", JSON.stringify({ ...target, redirectUri, state, verifier }));
    location.assign(url);
  } catch (error) {
    signInStatus.textContent = `Could not sign in to ${label}: ${error.message}`;
  }
}

/** Completes a sign-in when Microsoft or Google has sent the browser back here. */
async function finishSignIn() {
  // Microsoft replies after the "#", Google after the "?".
  const reply = new URLSearchParams(location.search || location.hash.slice(1));
  const state = reply.get("state");
  if (!state) return;
  // Takes the code out of the address bar and history.
  history.replaceState(null, "", `${location.pathname}#control`);
  const saved = JSON.parse(sessionStorage.getItem("signIn") ?? "null");
  sessionStorage.removeItem("signIn");
  if (saved?.state !== state) {
    signInStatus.textContent = "That sign-in was not started in this tab. Choose Sign in again.";
    return;
  }
  const { state: _, redirectUri, verifier, ...target } = saved;
  const label = target.account ?? "the new mailbox";
  const code = reply.get("code");
  if (!code) {
    signInStatus.textContent = `Sign-in for ${label} was cancelled or refused (${reply.get("error")}).`;
    return;
  }
  signInStatus.textContent = `Signing in ${label}…`;
  // The page is shown while this runs.
  try {
    const result = await api("/api/control/connect/finish", { ...target, redirectUri, verifier, code });
    // A new mailbox is named by the service.
    const account = target.account ?? result.account;
    signInStatus.textContent = `${account} is signed in as ${result.address}.`;
    // Shows that the new sign-in works, and clears the old error.
    await pull(account);
  } catch (error) {
    signInStatus.textContent = `Could not sign in to ${label}: ${error.message}`;
  }
}

/** Pulls one mailbox: its Inbox and calendars, or with "spam" only its spam folder, or with "tasks" its tasks. */
async function pull(name, folder = "inbox") {
  if (pulling.has(name)) return;
  // Every task is pulled, whatever its date.
  const days = folder === "tasks" ? null : chosenDays(pullRange, false);
  if (!days && folder !== "tasks") {
    controlStatus.textContent = "Choose the dates to pull emails from.";
    return;
  }
  controlStatus.textContent = "";
  const { from: since, to: before } = days ? rangeQuery(...days) : {};
  const errors = { spam: spamErrors, tasks: taskErrors }[folder] ?? pullErrors;
  pulling.set(name, folder);
  errors.delete(name);
  renderMailboxes();
  try {
    await api(`/api/control/pull?${new URLSearchParams({ mailbox: name })}`, { since, before, folder });
  } catch (error) {
    errors.set(name, error.message);
  }
  await loadStatuses();
  pulling.delete(name);
  renderMailboxes();
  // Spam and tasks are kept apart, so the lists do not change.
  if (folder !== "inbox") return;
  load();
  loadMailboxes();
}

/** Pulls from each of these mailboxes what a pull menu's choice lists, such as "inbox spam". */
async function pullChosen(choice, accounts) {
  const folders = choice.split(" ");
  // Checked once here, as a later tasks pull would clear the message.
  if (folders.some((folder) => folder !== "tasks") && !chosenDays(pullRange, false)) {
    controlStatus.textContent = "Choose the dates to pull emails from.";
    return;
  }
  // One request per mailbox and folder, so each shows its own progress and stays within the request time limit.
  for (const { name, provider } of accounts) {
    for (const folder of folders) {
      if (folder !== "tasks" || provider === "outlook") await pull(name, folder);
    }
  }
}

const ACTION_TITLES = {
  read: ({ value }) => (value ? "Mark as read" : "Mark as unread"),
  flag: ({ value }) => (value ? "Flag" : "Remove flag"),
  addCategory: ({ category }) => `Add category “${category}”`,
  removeCategory: ({ category }) => `Remove category “${category}”`,
  move: () => "Move email",
  create: ({ type }) => (type === "task" ? "Create task" : "Create event"),
  draft: () => "Draft email",
  update: ({ type }) => (type === "task" ? "Change task" : "Change event"),
  complete: ({ value }) => (value ? "Complete task" : "Reopen task"),
  delete: ({ type }) => `Delete ${type === "calendar" ? "event" : type}`,
  notSpam: () => "Report as not spam and move to Inbox",
  reportPhishing: () => "Report phishing and delete email",
  deleteSpam: () => "Delete spam email",
};
const DELETIONS = ["delete", "deleteSpam", "reportPhishing"];
const STATUS_TITLES = {
  pending: "Waiting for approval", approved: "Queued", running: "Running", done: "Done", failed: "Failed",
  rejected: "Rejected", cleared: "Cleared",
};

function taskSummary({ title, due, importance, list }) {
  return [title, due !== undefined && (due ? `due ${when(`${due}T00:00:00Z`, true)}` : "no due date"),
    importance && `${importance} importance`, list].filter(Boolean).join(" · ");
}

/** For example "Repeats every 2 weeks on Monday, Friday, 10 times". */
function repeatSummary({ every, interval = 1, days, week, until, count }) {
  const set = days && Object.keys(DAY_SETS).find((name) => String(DAY_SETS[name]) === String(days));
  const names = days && (set ?? days.map(capitalized).join(week ? " or " : ", "));
  const on = names ? ` on ${week ? `the ${week} ` : ""}${names}` : "";
  const ends = until ? ` until ${when(`${until}T00:00:00Z`, true)}` : count ? `, ${count} times` : "";
  return `Repeats every ${interval > 1 ? `${interval} ${every}s` : every}${on}${ends}`;
}

function eventSummary({ subject, start, end, isAllDay, location, repeat }) {
  const times = isAllDay
    ? `${when(start, true)} – ${when(addDays(end, -1), true)}`
    : `${when(start)} – ${when(end)}`;
  return [subject, times, repeat && repeatSummary(repeat), location].filter(Boolean).join(" · ");
}

// Folder and calendar IDs mean nothing to a reviewer, so their names are looked up.
function placeLine(label, mailbox, kind, id) {
  const line = element("span", `${label}: loading…`);
  mailboxChoices(mailbox).then((found) => {
    line.textContent = `${label}: ${found[kind].find((place) => place.id === id)?.name ?? "not found in this mailbox"}`;
  }).catch((error) => {
    line.textContent = `${label}: could not load its name (${error.message})`;
  });
  return line;
}

function actionEntry(entry) {
  const { action, target, status } = entry;
  const line = element("li");
  const info = button(undefined, () => openAction(entry), "info");
  info.dataset.id = entry.id;
  if (entry.id === shownAction) info.setAttribute("aria-current", "true");
  const title = ACTION_TITLES[action.action](action);
  const headline = element("span");
  headline.append(element("strong", title));

  const current = action.type === "calendar" && target.end
    ? eventSummary({ ...target, start: target.dateTime })
    : [target.subject, target.sender, target.dateTime && when(target.dateTime)].filter(Boolean).join(" · ");
  if (current) headline.append(" ", element("span", current));

  const details = element("span", undefined, "details about");
  if (action.event) details.append(element("span", `New: ${eventSummary(action.event)}`));
  if (action.task) details.append(element("span", `New: ${taskSummary({ ...action.task, list: action.list })}`));
  if (action.draft?.to.length) details.append(element("span", `To: ${action.draft.to.join(", ")}`));
  if (status === "pending" && action.action === "move") {
    details.append(placeLine("To folder", target.mailbox, "folders", action.folderId));
  }
  if (status === "pending" && action.action === "create" && action.type === "calendar") {
    details.append(placeLine("Calendar", target.mailbox, "calendars", action.calendarId));
  }
  const by = entry.source === "web" ? "you" : entry.requestedBy;
  details.append(element("span", target.mailbox), element("span", `by ${by}`), element("span", when(entry.createdAt)));
  if (entry.reason) details.append(element("span", `Reason: ${entry.reason}`));
  info.append(headline, details);

  if (status === "pending" && target.preview) {
    const preview = element("span", target.preview, "about preview");
    preview.title = target.preview;
    info.append(preview);
  }
  if (entry.error) info.append(element("span", entry.error, "failed"));
  if (status === "failed") {
    const box = element("input");
    box.type = "checkbox";
    box.checked = selectedFailed.has(entry.id);
    box.disabled = changingFailed;
    box.setAttribute("aria-label", `Select: ${title} ${target.subject ?? ""}`);
    box.addEventListener("change", () => {
      if (box.checked) selectedFailed.add(entry.id);
      else selectedFailed.delete(entry.id);
      renderFailedControls();
    });
    line.append(box);
  }
  line.append(info, entryControls(entry));
  return line;
}

function draftDetails({ to, cc, subject, body }) {
  return [
    definitions([["To", to.join(", ") || "Add in your mail app"], ["Cc", cc.join(", ")], ["Subject", subject]]),
    element("pre", body, "body"),
  ];
}

/** Approve and Reject, Retry, or how the action ended. */
function entryControls(entry) {
  const { action, target, status } = entry;
  const title = ACTION_TITLES[action.action](action);
  const control = (verb, onClick, className) => {
    const node = button(verb, onClick, className);
    node.setAttribute("aria-label", `${verb}: ${title} ${target.subject ?? ""}`);
    return node;
  };

  if (status === "pending") {
    const buttons = element("div", undefined, "row");
    const decide = async (decision) => {
      if (decision === "approve" && DELETIONS.includes(action.action)) {
        const effect = {
          email: "It moves to Deleted Items or Trash.", calendar: "It leaves your calendar.",
          task: "It is removed from Microsoft To Do.",
        }[action.type];
        if (!await ask(`Approve deleting "${target.subject || "(no subject)"}"? ${effect}`)) return;
      }
      buttons.querySelectorAll("button").forEach((node) => { node.disabled = true; });
      approvalsStatus.textContent = "Saving…";
      let message = "";
      try {
        await api("/api/decisions", { id: entry.id, decision });
      } catch (error) {
        message = `${title}: ${error.message}`;
      }
      await loadApprovals(message);
      if (decision === "approve") load();
    };
    buttons.append(control("Approve", () => decide("approve")), control("Reject", () => decide("reject"), "danger"));
    return buttons;
  }
  if (status === "failed") {
    const again = control("Retry", () => retry([entry]));
    again.disabled = changingFailed;
    return again;
  }
  return element("span", STATUS_TITLES[status] ?? status, "about");
}

function closeAction() {
  actionRequest++;
  shownAction = null;
  actionDetail.hidden = true;
  approvalsPage.querySelector(".info[aria-current]")?.removeAttribute("aria-current");
  renderFailedControls();
}

/** Shows an action beside the list, with the whole email or event it changes. */
async function openAction(entry) {
  const request = ++actionRequest;
  const { action, target, status } = entry;
  const opened = shownAction !== entry.id;
  shownAction = entry.id;
  actionDetail.hidden = false;
  approvalsPage.querySelector(".info[aria-current]")?.removeAttribute("aria-current");
  approvalsPage.querySelector(`.info[data-id="${CSS.escape(entry.id)}"]`)?.setAttribute("aria-current", "true");
  renderFailedControls();

  const controls = element("div", undefined, "actions row");
  controls.append(entryControls(entry));
  const about = definitions([
    ["Status", STATUS_TITLES[status] ?? status],
    ["Error", entry.error],
    ["Not reported", entry.reportError],
    ["Requested by", entry.source === "web" ? "you" : entry.requestedBy],
    ["Reason", entry.reason],
    ["Proposed", action.event ? eventSummary(action.event)
      : action.task && taskSummary({ ...action.task, list: action.list })],
    ["Notes", action.task?.notes],
    ["Mailbox", target.mailbox],
    ["Requested", when(entry.createdAt)],
    ["Last changed", when(entry.updatedAt)],
  ]);
  const places = [];
  if (action.action === "move") places.push(placeLine("To folder", target.mailbox, "folders", action.folderId));
  if (action.action === "create" && action.type === "calendar") places.push(placeLine("Calendar", target.mailbox, "calendars", action.calendarId));
  const record = element("section");
  actionDetail.replaceChildren(closeButton(closeAction),
    element("h2", ACTION_TITLES[action.action](action)), controls, about, ...places, json("Action (JSON)", entry), record);
  if (opened) actionDetail.scrollTop = 0;

  const kind = { email: "email", calendar: "event", task: "task" }[action.type];
  const id = entry.itemId ?? action.id;
  if (action.draft) {
    record.append(...draftDetails(action.draft));
  } else if (!id) {
    record.append(element("p", "There is no saved event yet.", "about"));
  } else {
    record.append(element("p", "Loading…"));
    try {
      // Until it has moved, an email from the spam folder is still with the spam.
      const unmoved = action.action in SPAM_CHANGES && status !== "done";
      const path = action.type === "task" ? `/api/tasks/${id}` : `/api/items/${action.type}/${id}`;
      const item = await api(unmoved ? `/api/spam/${id}` : path);
      if (request !== actionRequest) return;
      const archived = item.deletedAt
        ? [element("p", `Deleted ${when(item.deletedAt)}. This is the copy kept in the archive.`, "about")]
        : [];
      record.replaceChildren(element("h3", item.data.subject || "(no subject)"), ...archived,
        ...(action.type === "task" ? taskRecord(item) : recordDetails(item)));
    } catch (error) {
      if (request !== actionRequest) return;
      record.replaceChildren(element("p", `Could not load the ${kind}: ${error.message}`));
    }
  }
}

function failedTargets() {
  const ids = targetIds(selectedFailed, shownAction);
  return failedEntries.filter(({ id }) => ids.includes(id));
}

function renderFailedControls() {
  const ticked = selectedFailed.size;
  selectFailed.checked = ticked > 0 && ticked === failedEntries.length;
  selectFailed.indeterminate = ticked > 0 && ticked < failedEntries.length;
  selectFailed.disabled = changingFailed;
  const count = failedTargets().length;
  retrySelected.disabled = changingFailed || count === 0;
  retrySelected.textContent = count ? `Retry selected (${count})` : "Retry selected";
  clearSelected.disabled = changingFailed || count === 0;
  clearSelected.textContent = count ? `Clear selected (${count})` : "Clear selected";
}

function renderFailed() {
  failedSection.hidden = failedEntries.length === 0;
  failedActions.replaceChildren(...failedEntries.map(actionEntry));
  renderFailedControls();
}

/** Retries failed changes one at a time, so one failure does not stop the others. */
async function retry(entries) {
  if (changingFailed || entries.length === 0) return;
  // A change can fail after reaching the mailbox, and repeating a new event or draft would add it twice.
  const events = entries.filter(({ action }) => action.action === "create").length;
  const drafts = entries.filter(({ action }) => action.action === "draft").length;
  const deletions = entries.filter(({ action }) => DELETIONS.includes(action.action)).length;
  const warnings = [
    deletions && `${deletions} of these will delete an email or event.`,
    events && `Check your calendar first: retrying could add ${events} event(s) a second time.`,
    drafts && `Check your Drafts first: retrying could save ${drafts} draft(s) a second time.`,
  ].filter(Boolean);
  if (warnings.length && !await ask(`${warnings.join(" ")} Retry?`, "Retry")) return;
  changingFailed = true;
  renderFailed();
  const failures = [];
  let queued = 0;
  for (const [index, { id }] of entries.entries()) {
    approvalsStatus.textContent = `Retrying ${index + 1} of ${entries.length}…`;
    try {
      const result = await api("/api/decisions", { id, decision: "retry" });
      if (!result.item && !result.deleted && !result.drafted) queued++;
      selectedFailed.delete(id);
    } catch (error) {
      failures.push(error.message);
    }
  }
  changingFailed = false;
  const done = entries.length - failures.length - queued;
  await loadApprovals([
    done && `${done} done.`,
    queued && `${queued} queued; will be applied shortly.`,
    failures.length && `${failures.length} failed: ${failures[0]}`,
  ].filter(Boolean).join(" "));
  load();
}

/** Takes failed changes off the list without making them. */
async function clearFailed(entries) {
  if (changingFailed || entries.length === 0) return;
  changingFailed = true;
  renderFailed();
  const failures = [];
  for (const [index, { id }] of entries.entries()) {
    approvalsStatus.textContent = `Clearing ${index + 1} of ${entries.length}…`;
    try {
      const { action } = await api("/api/decisions", { id, decision: "clear" });
      selectedFailed.delete(id);
      if (id === shownAction) closeAction();
      if (chatCards.has(id)) renderCard(action);
    } catch (error) {
      failures.push(error.message);
    }
  }
  changingFailed = false;
  const done = entries.length - failures.length;
  await loadApprovals([
    done && `${done} cleared.`,
    failures.length && `${failures.length} could not be cleared: ${failures[0]}`,
  ].filter(Boolean).join(" "));
}

async function loadApprovals(message = "") {
  const request = ++approvalsRequest;
  try {
    const { pending, failed, recent } = await api("/api/approvals");
    if (request !== approvalsRequest) return;
    pendingCount.textContent = pending.length;
    pendingCount.hidden = pending.length === 0;
    pendingActions.replaceChildren(...pending.map(actionEntry));
    failedEntries = failed;
    for (const id of selectedFailed) {
      if (!failed.some((entry) => entry.id === id)) selectedFailed.delete(id);
    }
    renderFailed();
    recentActions.replaceChildren(...recent.map(actionEntry));
    for (const entry of [...pending, ...failed, ...recent]) {
      if (chatCards.has(entry.id)) renderCard(entry);
    }
    // The open action may have moved on, for example from waiting to done.
    const shown = [...pending, ...failed, ...recent].find((entry) => entry.id === shownAction);
    if (shown) openAction(shown);
    approvalsStatus.textContent = message || (pending.length ? "" : "Nothing is waiting for approval.");
  } catch (error) {
    if (request !== approvalsRequest) return;
    approvalsStatus.textContent = message || `Could not load approvals: ${error.message}`;
  }
}

/** A change the assistant proposed, shown in the chat with the buttons to approve or reject it. */
function renderCard(entry) {
  const { action, target, status } = entry;
  const card = chatCards.get(entry.id);
  const details = action.draft
    ? draftDetails(action.draft)
    : [
      element("p", action.event ? eventSummary(action.event) : target.subject),
      ...(action.action === "create" && action.type === "calendar"
        ? [placeLine("Calendar", target.mailbox, "calendars", action.calendarId)] : []),
      ...(action.task
        ? [element("p", taskSummary({ ...action.task, title: undefined, list: action.list }), "about")] : []),
    ];
  const state = element("div", undefined, "row");
  state.append(entryControls(entry));
  if (action.draft && status === "done") state.append(element("span", "Saved to Drafts, not sent.", "about"));
  card.replaceChildren(element("strong", ACTION_TITLES[action.action](action)), ...details,
    element("p", target.mailbox, "about"), ...(entry.error ? [element("p", entry.error, "failed")] : []), state);
}

function addMessage(who, text) {
  const line = element("li", undefined, who);
  line.append(element("span", who === "user" ? "You" : "Assistant", "hidden-label"), element("p", text));
  chatLog.append(line);
  chatScroll.scrollTop = chatScroll.scrollHeight;
  return line;
}

function setChatBusy(busy) {
  chatBusy = busy;
  chatForm.querySelector("button").disabled = busy;
}

function markOpenChat() {
  for (const entry of chatList.querySelectorAll("button")) {
    if (entry.dataset.id === chatId) entry.setAttribute("aria-current", "true");
    else entry.removeAttribute("aria-current");
  }
}

async function loadChats() {
  const request = ++chatsRequest;
  try {
    const chats = await api("/api/chat");
    if (request !== chatsRequest) return;
    chatList.replaceChildren(...chats.map(({ id, title, updatedAt }) => {
      const entry = button(undefined, () => openChat(id));
      entry.dataset.id = id;
      entry.append(element("span", title), element("span", when(updatedAt), "about"));
      const line = element("li");
      line.append(entry);
      return line;
    }));
    chatsStatus.textContent = chats.length ? "" : "No saved chats yet.";
    markOpenChat();
  } catch (error) {
    if (request !== chatsRequest) return;
    chatsStatus.textContent = `Could not load your chats: ${error.message}`;
  }
}

function addWorking() {
  addMessage("assistant", "Working…").classList.add("working");
}

function chatFailed(error) {
  chatLog.querySelector(".working")?.remove();
  addMessage("assistant", error.message).querySelector("p").className = "failed";
  setChatBusy(false);
}

function renderChat({ messages, running }) {
  chatCards.clear();
  chatLog.replaceChildren();
  chatHint.hidden = messages.length > 0;
  for (const { role, text, failed, actions } of messages) {
    const line = addMessage(role, text);
    if (failed) line.querySelector("p").className = "failed";
    for (const entry of actions) {
      const card = element("div", undefined, "card");
      chatCards.set(entry.id, card);
      renderCard(entry);
      line.append(card);
    }
  }
  if (running) addWorking();
  chatScroll.scrollTop = chatScroll.scrollHeight;
  setChatBusy(running);
}

/** Shows a saved chat, and if a reply is on the way, waits for it. */
async function followChat(id, request) {
  const deadline = Date.now() + POLL_FOR;
  let errors = 0;
  let shown = false;
  let waited = false;
  for (;;) {
    try {
      const chat = await api(`/api/chat?${new URLSearchParams({ id })}`);
      if (request !== chatRequest) return;
      errors = 0;
      if (!shown || !chat.running) renderChat(chat);
      shown = true;
      if (!chat.running) {
        // An event added without approval is not in the lists yet. The Tasks tab loads when it is opened.
        if (waited && chat.messages.at(-1)?.actions.some(({ status }) => status === "done")) load();
        break;
      }
      waited = true;
    } catch (error) {
      if (request !== chatRequest) return;
      // One failed check must not lose sight of a reply that is still coming.
      if (++errors >= 3) throw error;
    }
    if (Date.now() > deadline) throw new Error("The assistant is still working. Open this chat again later.");
    await new Promise((resolve) => setTimeout(resolve, POLL_EVERY));
    if (request !== chatRequest) return;
  }
  // The number waiting for approval may have changed, and the chat moves to the top.
  loadApprovals();
  loadChats();
}

/** Clears the conversation to show another chat, or with null a new one. */
function showChat(id) {
  chatId = id;
  chatRequest++;
  chatCards.clear();
  chatLog.replaceChildren();
  chatHint.hidden = id !== null;
  setChatBusy(id !== null);
  markOpenChat();
  chatForm.elements.message.focus();
}

async function openChat(id) {
  showChat(id);
  addWorking();
  try {
    await followChat(id, chatRequest);
  } catch (error) {
    chatFailed(error);
  }
}

async function sendChat() {
  const message = chatForm.elements.message.value.trim();
  if (!message || chatBusy) return;
  const request = ++chatRequest;
  setChatBusy(true);
  chatForm.reset();
  chatHint.hidden = true;
  addMessage("user", message);
  addWorking();
  let sent = false;
  try {
    const { id } = await api("/api/chat",
      { message, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...(chatId && { chatId }) });
    sent = true;
    loadChats();
    if (request !== chatRequest) return;
    chatId = id;
    await followChat(id, request);
  } catch (error) {
    if (request !== chatRequest) return;
    // Kept, so that it can be sent again.
    if (!sent) chatForm.elements.message.value = message;
    chatFailed(error);
  }
}

/** Local midnight, `days` from today. */
function dayStart(days) {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + days);
  return date;
}

// An all-day event's times are dates, so they are read as local ones.
function localTime(value, allDay) {
  return new Date(allDay ? `${value.slice(0, 10)}T00:00` : value);
}

function hasLabel(email, label) {
  return (email.categories ?? []).some((name) => name.toLowerCase() === label.toLowerCase());
}

function countRow(name, counts, className) {
  const line = element("tr", undefined, className);
  const title = element("th", name);
  title.scope = "row";
  line.append(title, ...counts.map((count) => element("td", count)));
  return line;
}

/** Opens a record from the Summary page on its own tab. */
function openFromSummary(item) {
  location.hash = `#${item.type}`;
  // Switched now, as switching after would close the record being opened.
  showType(item.type);
  if (item.type === "calendar") calendarView.goTo(localTime(item.dateTime, item.isAllDay));
  open(item);
}

function summaryEntry(item, about = "") {
  const entry = button(undefined, () => openFromSummary(item), item.isRead === false ? "item unread" : "item");
  const meta = element("span", undefined, "meta");
  const tags = element("span", undefined, "tags");
  tags.append(accountTag(item), ...(item.type === "email" ? [senderName(item)] : []));
  meta.append(tags, element("time", when(item.dateTime, item.isAllDay)));
  entry.append(meta, element("strong", item.subject || "(no subject)"),
    ...(about ? [element("span", about, "about")] : []));
  const line = element("li");
  line.append(entry);
  return line;
}

/**
 * The days a date range filter covers, from the first up to the day after the last; undefined
 * for any date. Presets count back from today, or with `ahead` forward from it.
 */
function chosenDays(form, ahead) {
  const { range, first, last } = form.elements;
  if (range.value === "custom") {
    if (!first.value && !last.value) return undefined;
    // A date left empty leaves that end open.
    const from = new Date(`${first.value || "1970-01-01"}T00:00`);
    const to = new Date(`${last.value || "9999-12-30"}T00:00`);
    to.setDate(to.getDate() + 1);
    return [from, to];
  }
  const count = Number(range.value);
  if (!count) return undefined;
  return ahead ? [dayStart(0), dayStart(count)] : [dayStart(1 - count), dayStart(1)];
}

/** Days as the server takes them: the times they start and end here, and their dates. */
function rangeQuery(from, to) {
  const time = (date) => `${date.toISOString().slice(0, 19)}Z`;
  const day = (date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0")).join("-");
  return { from: time(from), to: time(to), fromDay: day(from), toDay: day(to) };
}

function showDates(form, dates = form.querySelector(".dates")) {
  dates.hidden = form.elements.range.value !== "custom";
}

/**
 * What the Summary page's date range asks for, each as a name and its days: the emails to count, and
 * one or two counts of events. Undefined until a custom date is chosen.
 */
function summaryPeriods() {
  const days = chosenDays(summaryFilters, false);
  if (!days) return undefined;
  const { range, first, last } = summaryFilters.elements;
  if (range.value === "custom") {
    const date = (day) => day.toLocaleDateString(undefined, { dateStyle: "medium" });
    const start = first.value && date(days[0]);
    const end = last.value && date(new Date(`${last.value}T00:00`));
    let name = start === end ? start : `${start} – ${end}`;
    if (!start) name = `Until ${end}`;
    if (!end) name = `From ${start}`;
    return { custom: true, emails: [name, ...days], events: [[name, ...days]] };
  }
  const count = Number(range.value);
  if (count === 1) return { emails: ["Today", ...days], events: [["Today", ...days]] };
  const back = [`Last ${count} days`, ...days];
  return { emails: back, events: [back, [`Next ${count} days`, ...chosenDays(summaryFilters, true)]] };
}

function headings(line, names) {
  line.replaceChildren(element("td"), ...names.map((name) => element("th", name)));
}

function renderSummary({ emails, events, totals }, needAction, period) {
  const [name, from, to] = period.emails;
  // The events asked for can reach further than the emails.
  const received = emails.filter((email) => new Date(email.dateTime) >= from && new Date(email.dateTime) < to);
  headings(emailHeadings, [name, "All"]);
  const emailRow = (title, matches, total, className) =>
    countRow(title, [received.filter(matches).length, total], className);
  emailCounts.replaceChildren(
    emailRow("Received", () => true, totals.All),
    ...TRIAGE_LABELS.map((label) => emailRow(label, (email) => hasLabel(email, label), totals[label],
      label === "Action" ? "needs-action" : undefined)),
    emailRow("No category", (email) => !TRIAGE_LABELS.some((label) => hasLabel(email, label)), totals.None),
  );

  const active = events.filter((event) => !event.isCancelled && !isOrphan(event)).map((event) => ({
    ...event, start: localTime(event.dateTime, event.isAllDay), end: localTime(event.endTime, event.isAllDay),
  }));
  const during = ([, first, after]) =>
    active.filter(({ start, end }) => start < after && (end > first || start >= first));
  headings(eventHeadings, period.events.map(([title]) => title));
  eventCounts.replaceChildren(countRow("Events", period.events.map((each) => during(each).length)));

  const actions = received.filter((email) => hasLabel(email, "Action")).length;
  actionEmails.replaceChildren(...needAction.slice(0, SUMMARY_LIST).map((item) => summaryEntry(item)));
  if (!needAction.length) actionEmails.append(element("li", "No emails need action in these dates.", "about"));
  allAction.hidden = actions <= SUMMARY_LIST;
  allAction.textContent = `Show all ${actions} in Email`;

  // A preset lists what is still to come; a custom range lists all of its events.
  const now = new Date();
  const listed = period.custom ? during(period.events[0])
    : during(period.events.at(-1)).filter(({ end }) => end > now);
  comingTitle.textContent = period.custom ? "Events in these dates" : "Coming up";
  comingEvents.replaceChildren(
    ...listed.slice(0, SUMMARY_LIST).map((item) => summaryEntry(item, item.location ?? "")));
  if (!listed.length) comingEvents.append(element("li", "No events.", "about"));
}

async function loadSummary() {
  const request = ++summaryRequest;
  showDates(summaryFilters);
  const period = summaryPeriods();
  if (!period || period.emails[1] >= period.emails[2]) {
    summaryReport.hidden = true;
    summaryStatus.textContent = period ? "The first date is after the last." : "Choose a date.";
    return;
  }
  summaryStatus.textContent = "Loading…";
  // From the first day of any count to the last.
  const days = rangeQuery(period.events[0][1], period.events.at(-1)[2]);
  const action = { type: "email", category: "Action", ...rangeQuery(period.emails[1], period.emails[2]) };
  try {
    const [summary, needAction] = await Promise.all(
      [api(`/api/summary?${new URLSearchParams(days)}`), api(`/api/items?${new URLSearchParams(action)}`)]);
    if (request !== summaryRequest) return;
    renderSummary(summary, needAction.items, period);
    summaryReport.hidden = false;
    summaryStatus.textContent = "";
  } catch (error) {
    if (request !== summaryRequest) return;
    summaryReport.hidden = true;
    summaryStatus.textContent = `Could not load the summary: ${error.message}`;
  }
}

/** The welcome page's sign-in time. A local server has no sign-in, so none is shown. */
async function loadSignIn() {
  // The page is only a welcome, so it says nothing if the time cannot be read.
  const { signedInAt } = await api("/api/me").catch(() => ({}));
  lastSignIn.hidden = !signedInAt;
  if (signedInAt) lastSignIn.textContent = `Last sign-in: ${when(signedInAt)}`;
}

// The Email and Calendar tabs share one list, which shows one type at a time.
function showType(type) {
  if (filters.elements.type.value === type) return;
  filters.elements.type.value = type;
  for (const node of agendaPage.querySelectorAll("[data-only]")) node.hidden = node.dataset.only !== type;
  // A disabled field is left out of the query.
  filters.elements.order.disabled = type !== "email";
  filters.elements.categories.disabled = type !== "email";
  filters.elements.noDrawer.disabled = type !== "email";
  filters.elements.upcoming.disabled = type !== "calendar";
  filters.elements.q.placeholder = `Search subject, ${type === "email" ? "sender" : "place"}`;
  for (const radio of dateList.querySelectorAll("input")) {
    if (Number(radio.value) > 1) {
      radio.nextElementSibling.textContent = `${type === "email" ? "Last" : "Next"} ${radio.value} days`;
    }
  }
  renderDateFilter();
  selected.clear();
  anchor = null;
  bulkStatus.textContent = "";
  // Close the other type's record, including one still being loaded or saved.
  detailRequest++;
  shownId = null;
  detail.hidden = true;
  clearTimeout(typing);
  showLayout();
  load();
}

function navigate() {
  const pages = ["#summary", "#email", "#calendar", "#tasks", "#spam", "#assistant", "#approvals", "#control"];
  const page = pages.includes(location.hash) ? location.hash : "#home";
  const listing = page === "#email" || page === "#calendar";
  homePage.hidden = page !== "#home";
  summaryPage.hidden = page !== "#summary";
  agendaPage.hidden = !listing;
  tasksPage.hidden = page !== "#tasks";
  spamPage.hidden = page !== "#spam";
  assistantPage.hidden = page !== "#assistant";
  approvalsPage.hidden = page !== "#approvals";
  controlPage.hidden = page !== "#control";
  // Only the tabs are marked, not the title that also leads home.
  for (const link of document.querySelectorAll("nav > a")) {
    if (link.hash === page) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (listing) showType(page.slice(1));
  // Another page was opened directly, so have the email list ready.
  else if (!filters.elements.type.value) showType("email");
  if (page === "#home") loadSignIn();
  if (page === "#summary") loadSummary();
  if (page === "#tasks") {
    loadTaskMailboxes();
    loadTasks();
  }
  if (page === "#spam") loadSpam();
  if (page === "#assistant") {
    chatForm.elements.message.focus();
    loadChats();
    // A proposal may have been decided on the Approvals tab.
    if (chatCards.size) loadApprovals();
  }
  if (page === "#approvals") loadApprovals();
  if (page === "#control") {
    loadStatuses();
    loadColors();
  }
}

async function loadColors() {
  const request = ++colorsRequest;
  try {
    const value = await api("/api/colors");
    if (request !== colorsRequest) return;
    colorsStatus.textContent = "";
    useColors(value);
  } catch (error) {
    // The lists still work, with plain tags.
    if (request === colorsRequest) colorsStatus.textContent = `Could not load the colors: ${error.message}`;
  }
}

function useColors(value) {
  colors = { ...colors, ...value };
  // Rows may have been listed before the colors arrived.
  document.querySelectorAll(".tag[data-folder]").forEach(colorFolder);
  document.querySelectorAll(".tag[data-mailbox]").forEach(colorMailbox);
  calendarView.render();
  // Unsaved changes are kept.
  if (!colorsChanged) editColors();
}

function editColors() {
  draft = structuredClone(colors);
  colorsChanged = false;
  renderColorEditor();
}

function changeColors(changed = true) {
  colorsChanged = changed;
  saveColors.disabled = discardColors.disabled = !changed;
  colorsStatus.textContent = "";
}

function renderColorEditor() {
  // Not before they are read, so that saving cannot replace them with nothing.
  if (!draft) return;
  colorsEditor.hidden = false;
  saveColors.disabled = discardColors.disabled = !colorsChanged;
  folderColors.replaceChildren(...Object.keys(draft.folders).map((name) => {
    const line = swatch(draft.folders, name, name, "tag folder");
    const remove = button("×", () => {
      delete draft.folders[name];
      changeColors();
      renderColorEditor();
    });
    remove.title = `Remove the color of ${name}`;
    remove.setAttribute("aria-label", remove.title);
    line.append(remove);
    return line;
  }));
  otherColors.replaceChildren(...draft.otherFolders.map((_, index) =>
    swatch(draft.otherFolders, index, `Other ${index + 1}`, "tag folder")));
  // Named after the mailboxes that have each color.
  const names = [...new Set(mailboxes.map((item) => item.name))].sort();
  mailboxColors.replaceChildren(...draft.mailboxes.map((_, index) => {
    const using = names.filter((name, place) => place % draft.mailboxes.length === index);
    return swatch(draft.mailboxes, index, using.join(", ") || `Color ${index + 1}`, "tag");
  }));
}

/** A color picker with a tag showing the color. It keeps how see-through the color is. */
function swatch(group, key, name, className) {
  const tag = element("span", name, className);
  paint(tag, group[key]);
  const picker = element("input");
  picker.type = "color";
  picker.setAttribute("aria-label", `Color of ${name}`);
  const hex = /^(#[0-9a-f]{6})([0-9a-f]{2})?$/i.exec(group[key]);
  picker.value = hex?.[1] ?? "#000000";
  const alpha = hex ? hex[2] ?? "" : "55";
  picker.addEventListener("input", () => {
    group[key] = picker.value + alpha;
    paint(tag, group[key]);
    changeColors();
  });
  const label = element("label");
  label.append(picker, tag);
  const line = element("span", undefined, "swatch");
  line.append(label);
  return line;
}

async function saveDraftColors() {
  // Nothing can be edited until the reply, which replaces the draft.
  colorsEditor.disabled = true;
  colorsStatus.textContent = "Saving…";
  try {
    const saved = await api("/api/control/colors", draft);
    // A load still under way may have the old colors.
    colorsRequest++;
    changeColors(false);
    useColors(saved);
    colorsStatus.textContent = "Colors saved.";
  } catch (error) {
    colorsStatus.textContent = `Could not save the colors: ${error.message}`;
  }
  colorsEditor.disabled = false;
}

async function loadMailboxes() {
  try {
    mailboxes = await api("/api/mailboxes");
  } catch {
    // The list still works; only the mailbox filter and new events are missing.
    return;
  }
  const fieldset = mailboxList.querySelector("fieldset");
  const chosen = fieldset.querySelector(":checked")?.value;
  const [legend, all] = fieldset.children;
  const choice = ([value, text]) => {
    const radio = element("input");
    Object.assign(radio, { type: "radio", name: "mailbox", value, autocomplete: "off", checked: value === chosen });
    const label = element("label", ` ${text}`);
    label.prepend(radio);
    return label;
  };
  fieldset.replaceChildren(legend, all, ...groupChoices(mailboxes).map(choice),
    ...mailboxes.map(({ name, address }) => choice([name, `${name} (${address})`])));
  // The chosen mailbox or group may have been removed.
  if (!fieldset.querySelector(":checked")) all.control.checked = true;
  renderMailboxFilter();
  renderSpamMailboxes();
  newEvent.disabled = mailboxes.length === 0;
  // Rows listed before the mailboxes arrived have no color yet.
  document.querySelectorAll(".tag[data-mailbox]").forEach(colorMailbox);
  calendarView.render();
  renderColorEditor();
}

/** The tray is colored while one mailbox is shown, and its name says which. */
function renderMailboxFilter() {
  const chosen = mailboxList.querySelector(":checked");
  mailboxButton.setAttribute("aria-label", `Mailbox: ${chosen.parentElement.textContent.trim()}`);
  mailboxButton.classList.toggle("active", chosen.value !== "");
}

/** The calendar is colored while dates are limited, and its name says how. */
function renderDateFilter() {
  const chosen = dateList.querySelector(":checked");
  dateButton.setAttribute("aria-label", `Date range: ${chosen.parentElement.textContent.trim()}`);
  dateButton.classList.toggle("active", chosen.value !== "");
}

/** The funnel is filled while it filters, and its name lists the ticked categories. */
function renderCategoryFilter() {
  const ticked = [...categoryList.querySelectorAll(":checked")].map((box) => box.parentElement.textContent.trim());
  categoryButton.setAttribute("aria-label", `Filter by category${ticked.length ? `: ${ticked.join(", ")}` : ""}`);
  categoryButton.classList.toggle("active", ticked.length > 0);
}

// The button stands for a hidden box in the filter form, so resetting the form covers it.
function renderDrawerFilter() {
  drawerButton.setAttribute("aria-pressed", filters.elements.noDrawer.checked);
}

// Never act on items chosen under a different filter.
function filtersChanged(delay) {
  renderMailboxFilter();
  renderDateFilter();
  renderCategoryFilter();
  renderDrawerFilter();
  showDates(filters, filterDates);
  selected.clear();
  anchor = null;
  for (const box of list.querySelectorAll(".check input")) box.checked = false;
  bulkStatus.textContent = "";
  renderBulk();
  clearTimeout(typing);
  typing = setTimeout(load, delay);
}

filters.addEventListener("input", () => filtersChanged(250));

// These are outside the filter form's element, so its listener does not hear them.
toolbarFilters.addEventListener("input", () => filtersChanged(250));
drawerButton.addEventListener("click", () => {
  filters.elements.noDrawer.checked = !filters.elements.noDrawer.checked;
  filtersChanged(0);
});
// The filter lists also open on hover, and stay open while the pointer is on them.
for (const menu of document.querySelectorAll(".hover-menu")) {
  const popover = menu.querySelector("[popover]");
  let closing;
  menu.addEventListener("pointerenter", (event) => {
    if (event.pointerType !== "mouse") return;
    clearTimeout(closing);
    popover.togglePopover(true);
  });
  menu.addEventListener("pointerleave", (event) => {
    // The short wait lets the pointer cross the gap between the button and the list.
    if (event.pointerType === "mouse") closing = setTimeout(() => popover.togglePopover(false), 300);
  });
}
// One mailbox or date range at a time, so a click on one closes the list. Arrow keys click with no detail.
for (const choiceList of [mailboxList, dateList]) {
  choiceList.addEventListener("click", (event) => {
    if (event.detail > 0 && event.target.closest("label")) choiceList.hidePopover();
  });
}
// How the list looks, not what is in it, so it is kept between visits and nothing is loaded again.
displayList.addEventListener("change", (event) => {
  localStorage.setItem(event.target.name, event.target.value);
  groupList();
});
displayList.addEventListener("click", (event) => {
  if (event.detail > 0 && event.target.closest("label")) displayList.hidePopover();
});
// Week unless None was chosen; its value is empty.
if (localStorage.getItem("groupBy") === "") displayList.querySelector('[value=""]').checked = true;
document.querySelector("#reset-filters").addEventListener("click", () => {
  // The hidden type field keeps the tab's value.
  filters.reset();
  filtersChanged(0);
});
filters.addEventListener("submit", (event) => event.preventDefault());
summaryFilters.addEventListener("submit", (event) => event.preventDefault());
summaryFilters.addEventListener("input", () => {
  showDates(summaryFilters);
  // A date being typed changes with each digit.
  clearTimeout(summaryTyping);
  summaryTyping = setTimeout(loadSummary, 250);
});
selectAll.addEventListener("change", () => {
  for (const id of items.keys()) {
    if (selectAll.checked) selected.add(id);
    else selected.delete(id);
  }
  for (const box of list.querySelectorAll(".check input")) box.checked = selectAll.checked;
  renderBulk();
});
for (const control of bulk.querySelectorAll("[data-action]")) {
  control.addEventListener("click", () => {
    // Closed here, because a button disabled by its own click no longer closes a popover.
    control.closest("[popover]").hidePopover();
    const { action, value } = control.dataset;
    bulkAct(selection("email"), action === "category"
      ? (item) => categoryChanges(item, value)
      : { action, value: value === "true" });
  });
}
for (const option of bulk.querySelectorAll("#menu-agent button")) {
  option.addEventListener("click", () => {
    option.closest("[popover]").hidePopover();
    processWithAgent(option.dataset.value, selection("email").map((item) => item.id));
  });
}
bulkDelete.addEventListener("click", async () => {
  // The Email and Calendar tabs each select one type.
  const targets = selection();
  // One is named, as a highlighted row may not be ticked.
  const what = (kind) => targets.length === 1 ? `"${targets[0].subject || "(no subject)"}"`
    : `${targets.length} selected ${kind}(s)`;
  const question = targets[0]?.type === "email"
    ? `Delete ${what("email")}? ${targets.length === 1 ? "It moves" : "They move"} to Deleted Items or Trash.`
    : `Delete ${what("event")} from your calendar? ` +
      "Only the selected occurrence of a repeating event is deleted.";
  if (await ask(question)) bulkAct(targets, { action: "delete" });
});
narrow.addEventListener("change", placeDetail);
// Shift-click selects items, not the text between them.
for (const container of [list, spamList]) {
  container.addEventListener("mousedown", (event) => {
    if (event.shiftKey) event.preventDefault();
  });
}
more.addEventListener("click", () => load(next));
allAction.addEventListener("click", () => {
  location.hash = "#email";
  showType("email");
  filters.reset();
  categoryList.querySelector('[value="Action"]').checked = true;
  // The Summary page counts emails in Drawer too, so all of them are shown.
  filters.elements.noDrawer.checked = false;
  // The same dates as on the Summary page.
  for (const name of ["range", "first", "last"]) filters.elements[name].value = summaryFilters.elements[name].value;
  filtersChanged(0);
});
newEvent.addEventListener("click", () => eventForm());
const calendarView = createCalendarView({
  root: calendarPane,
  fetchEvents: eventsBetween,
  mailboxes: () => mailboxes,
  colorOf: mailboxColor,
  openEvent: (item) => open(item),
  newEvent: (slot) => eventForm(undefined, slot),
});
for (const tab of calendarTabs.children) {
  tab.addEventListener("click", () => {
    calendarTab = tab.dataset.tab;
    showLayout();
    placeDetail();
    if (viewing()) calendarView.load();
  });
}
chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  sendChat();
});
// Enter sends, and Shift+Enter starts a new line.
chatForm.elements.message.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  sendChat();
});
newChat.addEventListener("click", () => showChat(null));
spamFilters.addEventListener("input", () => {
  // Never act on emails chosen under a different filter.
  spamSelected.clear();
  spamAnchor = null;
  spamAgentStatus.textContent = "";
  loadSpam();
});
spamFilters.addEventListener("submit", (event) => event.preventDefault());
spamSelectAll.addEventListener("change", () => {
  for (const id of spamItems.keys()) {
    if (spamSelectAll.checked) spamSelected.add(id);
    else spamSelected.delete(id);
  }
  for (const box of spamList.querySelectorAll("input[type=checkbox]")) box.checked = spamSelectAll.checked;
  renderSpamControls();
});
spamCheck.addEventListener("click", () => checkSpam(spamTargets()));
for (const [action, { button: control }] of Object.entries(SPAM_CHANGES)) {
  control.addEventListener("click", () => changeSpam(action, spamTargets()));
}
spamMore.addEventListener("click", () => loadSpam(spamNext));
taskFilters.addEventListener("input", () => {
  clearTimeout(tasksTyping);
  tasksTyping = setTimeout(loadTasks, 300);
});
taskFilters.addEventListener("submit", (event) => event.preventDefault());
taskNew.addEventListener("click", () => {
  closeTask();
  showTask();
});
tasksPull.addEventListener("click", pullTasks);
tasksMore.addEventListener("click", () => loadTasks(tasksNext));
addColor.addEventListener("submit", (event) => {
  event.preventDefault();
  const field = addColor.elements.folder;
  // Folders are colored by their own name, without those they are in.
  const name = field.value.trim().split("/").at(-1).toLowerCase();
  if (!name) return;
  if (!Object.hasOwn(draft.folders, name)) {
    draft.folders[name] = "#64748b55";
    changeColors();
    renderColorEditor();
  }
  field.value = "";
});
saveColors.addEventListener("click", saveDraftColors);
discardColors.addEventListener("click", () => {
  changeColors(false);
  editColors();
});

addMailbox.addEventListener("click", () => {
  addForm.hidden = !addForm.hidden;
  addMailbox.setAttribute("aria-expanded", String(!addForm.hidden));
});
addForm.addEventListener("submit", (event) => {
  event.preventDefault();
  signIn({ provider: addForm.elements.provider.value, name: addForm.elements.name.value });
});
pullRange.addEventListener("input", () => showDates(pullRange));
pullRange.addEventListener("submit", (event) => event.preventDefault());
for (const option of pullMenu.querySelectorAll("button")) {
  option.addEventListener("click", () => {
    pullMenu.hidePopover();
    pullChosen(option.dataset.pull, statuses);
  });
}
addEventListener("hashchange", navigate);
selectFailed.addEventListener("change", () => {
  selectedFailed.clear();
  if (selectFailed.checked) for (const { id } of failedEntries) selectedFailed.add(id);
  renderFailed();
});
retrySelected.addEventListener("click", () => retry(failedTargets()));
clearSelected.addEventListener("click", () => clearFailed(failedTargets()));

/** Gives the list this percentage of the width beside an open record, or with 0 the usual share. */
function sizeList(share) {
  const kept = share && Math.min(80, Math.max(15, share));
  if (kept) {
    splitter.parentElement.style.setProperty("--list-width", `${kept}%`);
    localStorage.setItem("listWidth", kept);
  } else {
    splitter.parentElement.style.removeProperty("--list-width");
    localStorage.removeItem("listWidth");
  }
  splitter.setAttribute("aria-valuenow", Math.round(kept || 42));
}
splitter.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  // Keeps the drag from selecting text.
  event.preventDefault();
  splitter.setPointerCapture(event.pointerId);
});
splitter.addEventListener("pointermove", (event) => {
  if (!splitter.hasPointerCapture(event.pointerId)) return;
  const { left, width } = splitter.parentElement.getBoundingClientRect();
  sizeList((event.clientX - left) / width * 100);
});
splitter.addEventListener("dblclick", () => sizeList(0));
splitter.addEventListener("keydown", (event) => {
  const step = { ArrowLeft: -2, ArrowRight: 2 }[event.key];
  if (!step) return;
  event.preventDefault();
  // From the width now shown, which may be held at a smallest size.
  sizeList(splitter.previousElementSibling.offsetWidth / splitter.parentElement.clientWidth * 100 + step);
});
sizeList(Number(localStorage.getItem("listWidth")) || 0);

// A local server has no sign-in to leave.
document.querySelector("#sign-out").hidden = ["localhost", "127.0.0.1"].includes(location.hostname);

// The Control plane's sub tabs. Their parts leave the page until tabs() puts them in its panels.
controlPage.append(...tabs([["Mailboxes", "#control-mailboxes"], ["Colors", "#control-colors"]].map(([name, id]) => {
  const part = controlPage.querySelector(id);
  part.remove();
  return [name, () => [part]];
})));

// Before navigating, as a return from a sign-in carries its reply in the address.
finishSignIn();
renderCategoryFilter();
renderDrawerFilter();
navigate();
loadColors();
loadMailboxes();
// For the number waiting in the navigation; the Approvals page has already asked for it.
if (location.hash !== "#approvals") loadApprovals();
