// Mail content is untrusted, so it is only ever added as text. Its HTML is shown only in a sandboxed frame.
import { createCalendarView } from "./calendar.js";
import {
  createGrid, createPopup, createSaves, createSide, parseTags, pencil, selectable, toast,
} from "./grid.js";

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
const selectedCount = document.querySelector("#selected-count");
const bulkFolder = document.querySelector("#bulk-folder");
const bulkCategory = document.querySelector("#bulk-category");
const bulkApply = document.querySelector("#bulk-apply");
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
const itemsGridRoot = document.querySelector("#items-grid");
const taskGridRoot = document.querySelector("#task-grid");
const spamGridRoot = document.querySelector("#spam-grid");
const spamPane = document.querySelector("#spam-list");
const spamBulk = document.querySelector("#spam-bulk");
const spamCount = document.querySelector("#spam-count");
const spamBulkStatus = document.querySelector("#spam-bulk-status");
const tasksPane = document.querySelector("#tasks-list");
const taskBulk = document.querySelector("#task-bulk");
const taskCount = document.querySelector("#task-count");
const taskBulkStatus = document.querySelector("#task-bulk-status");
const taskBulkDone = document.querySelector("#task-bulk-done");
const taskBulkImportance = document.querySelector("#task-bulk-importance");
const taskBulkApply = document.querySelector("#task-apply");
const taskBulkDelete = document.querySelector("#task-delete");
const side = document.querySelector("#side");
const sideSplitter = document.querySelector("#side-splitter");
const popupDialog = document.querySelector("#popup");
// A list or a grid, as last chosen on this browser.
let layout = localStorage.getItem("layout") === "list" ? "list" : "grid";
const saves = createSaves();
// Set when the page reloads itself, which needs no warning.
let leaving = false;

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
// The folders the bulk bar offers, with their ID in each of the selected mailboxes.
let bulkFolders = { names: [], folders: [] };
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
    leaving = true;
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

const appTags = (item) => (item.tags ?? []).map((tag) => element("span", tag, "tag app"));

/** A list's row: a tick box, the item, and its pencil. It can be dragged onto the navigation. */
function listLine(id, entry, checked, subject, chooseRow, edit, ...before) {
  const box = element("input", undefined, "pick");
  box.type = "checkbox";
  box.checked = checked;
  box.setAttribute("aria-label", `Select ${subject}`);
  const check = element("label", undefined, "check");
  check.append(box);
  const line = element("li");
  line.dataset.row = id;
  // A narrow screen has no panel to drop on, and there the open record goes inside its row.
  line.draggable = !narrow.matches;
  line.dataset.drag = id;
  line.append(check, ...before, entry, pencil(subject, edit));
  return line;
}

function row(item) {
  items.set(item.id, item);
  const entry = button(undefined, () => open(item),
    item.type === "calendar" ? "item event" : item.isRead === false ? "item unread" : "item");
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
    ...appTags(item),
  );
  meta.append(tags, element("time", when(item.dateTime, item.isAllDay)));
  const details = item.type === "email" ? ""
    : [item.calendar?.name, item.isCancelled ? "Cancelled" : ""].filter(Boolean).join(" · ");
  entry.append(meta, element("strong", item.subject || "(no subject)"),
    ...(details ? [element("span", details, "about")] : []));
  // An event's line cuts off what does not fit, so pointing at it shows the whole.
  if (item.type === "calendar") entry.title = [item.subject, details].filter(Boolean).join(" · ");
  return listLine(item.id, entry, selected.has(item.id), item.subject || "(no subject)", choose,
    () => openInPopup(item));
}

/** Ticks or unticks a list's or grid's row, or with `from` every row from that one to it. */
function tick(container, chosen, id, checked, from) {
  const rows = [...container.querySelectorAll("[data-row]")];
  const ids = rows.map((node) => node.dataset.row);
  const to = ids.indexOf(id);
  let start = ids.indexOf(from);
  if (start < 0) start = to;
  for (const node of rows.slice(Math.min(start, to), Math.max(start, to) + 1)) {
    if (checked) chosen.add(node.dataset.row);
    else chosen.delete(node.dataset.row);
    node.querySelector("input.pick").checked = checked;
  }
}

/** Ticks or unticks one item, or with `range` every item from the last one clicked to it. */
function choose(id, checked, range) {
  tick(listPane, selected, id, checked, range ? anchor : null);
  anchor = id;
  renderBulk();
}

/** Shows how much of a list is ticked, on each of its select-all boxes. */
function showSelectAll(container, ticked, total) {
  for (const all of container.querySelectorAll(".select-all")) {
    all.disabled = total === 0;
    all.checked = ticked > 0 && ticked === total;
    all.indeterminate = ticked > 0 && ticked < total;
  }
}

const shownText = (count, more) => `${count} shown${more === null ? "" : ", more can be loaded"}`;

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
 * The folders that all these mailboxes have, matched by name, each with its ID in each of them. Drawer,
 * for emails reviewed and to be kept, comes first; it may be inside another folder, as in Inbox/Drawer.
 */
async function commonFolders(mailboxNames) {
  const found = await Promise.all(mailboxNames.map(mailboxChoices));
  const drawers = found.map(({ folders }) =>
    folders.find((folder) => folder.name.split("/").at(-1).toLowerCase() === "drawer"));
  const drawer = drawers.every(Boolean);
  const byName = found.map(({ folders }) => new Map(folders.map((folder) => [folder.name.toLowerCase(), folder])));
  const others = found[0].folders
    .filter((folder) => !drawer || folder !== drawers[0])
    .map((folder) => byName.map((folders) => folders.get(folder.name.toLowerCase())))
    .filter((matches) => matches.every(Boolean));
  return [...(drawer ? [drawers] : []), ...others].map((matches, index) => ({
    name: drawer && index === 0 && mailboxNames.length > 1 ? "Drawer" : matches[0].name,
    ids: matches.map((folder) => folder.id),
    drawer: drawer && index === 0,
  }));
}

/**
 * Lists those folders in a menu. Drawer has the focus, so Enter chooses it. `move` is given a function
 * for the chosen folder's ID in each mailbox.
 */
function folderMenu(menu, mailboxNames, move) {
  const loading = element("span", "Loading folders…", "about");
  menu.replaceChildren(loading);
  return commonFolders(mailboxNames).then((found) => {
    // The menu may have been filled for other mailboxes meanwhile.
    if (loading.parentNode !== menu) return;
    const where = mailboxNames.length > 1 ? "every selected mailbox" : "this mailbox";
    const options = found.map(({ name, ids, drawer }) => {
      const option = button(name, () => {
        menu.hidePopover();
        move((mailbox) => ids[mailboxNames.indexOf(mailbox)]);
      });
      if (drawer) {
        option.className = "default";
        option.autofocus = true;
      }
      return option;
    });
    if (!found[0]?.drawer) {
      options.unshift(element("span", found.length ? `No Drawer folder in ${where}`
        : "These mailboxes have no folders in common", "about"));
    }
    menu.replaceChildren(...options);
    if (found[0]?.drawer && menu.matches(":popover-open")) options[0].focus();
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
  const chosen = bulkFolder.value;
  bulkFolders = { names: [], folders: [] };
  bulkFolder.replaceChildren(new Option("Keep folder", ""));
  if (!names.length) return;
  commonFolders(names).then((folders) => {
    if (folderChoices !== wanted) return;
    bulkFolders = { names, folders };
    bulkFolder.append(...folders.map(({ name }) => new Option(name, name)));
    bulkFolder.value = chosen;
    if (bulkFolder.selectedIndex < 0) bulkFolder.value = "";
  }).catch((error) => {
    // Asked for again at the next change of selection.
    if (folderChoices !== wanted) return;
    folderChoices = undefined;
    bulkStatus.textContent = `No folders: ${error.message}`;
  });
}

function renderBulk() {
  const ticked = [...selected].filter((id) => items.has(id)).length;
  const emails = selection("email");
  const targets = selection().length;
  showSelectAll(listPane, ticked, items.size);
  selectedCount.textContent = `${targets} selected`;
  bulk.hidden = targets === 0;
  for (const control of bulk.querySelectorAll("button, select, input")) control.disabled = bulkBusy || targets === 0;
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
    for (const id of ids) untick(listPane, selected, id);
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
  showPulls(menu, [mailbox]);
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
  trigger.disabled = pulling.has(mailbox.name) || !["inbox", "tasks"].some((folder) => canPull(mailbox, folder));
  return [trigger, menu];
}

/** Whether a mailbox's scopes give a pull anything to read there: "inbox", "spam" or "tasks". */
function canPull({ scopes = [] }, folder) {
  if (folder === "tasks") return scopes.includes("Task");
  return scopes.includes("Email") || (folder === "inbox" && scopes.includes("Calendar"));
}

/** Turns off the choices of a pull menu that none of these mailboxes has the scope for. */
function showPulls(menu, accounts) {
  for (const option of menu.querySelectorAll("button")) {
    option.disabled = !option.dataset.pull.split(" ").some((folder) => accounts.some((each) => canPull(each, folder)));
  }
}

// Microsoft To Do tasks have their own list too.
let tasksNext = null;
let tasksRequest = 0;
let taskDetailRequest = 0;
let taskShown = null;
let tasksTyping;
// The mailboxes that have tasks.
let taskMailboxes = [];
// The tasks in the list, and the IDs ticked among them.
const tasks = new Map();
const taskSelected = new Set();
let taskAnchor = null;
let taskBusy = false;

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
    ...(item.importance === "high" ? [element("span", "High importance", "flag")] : []), ...appTags(item));
  const meta = element("span", undefined, "meta");
  meta.append(tags, element("time", dueText(item.due)));
  const title = item.subject || "(no title)";
  entry.append(meta, element("strong", title), ...(item.preview ? [element("span", item.preview, "about")] : []));
  // A round button, so that completing a task does not look like selecting it.
  const done = button(item.isCompleted ? "✓" : "", async () => {
    done.disabled = true;
    if (!await changeTask({ action: "complete", id: item.id, value: !item.isCompleted })) done.disabled = false;
  }, "done");
  done.setAttribute("aria-pressed", item.isCompleted);
  done.setAttribute("aria-label", `Completed: ${title}`);
  done.title = item.isCompleted ? "Reopen" : "Mark done";
  return listLine(item.id, entry, taskSelected.has(item.id), title, chooseTask, () => {
    popUp(taskDetail);
    openTask(item.id);
  }, done);
}

function renderTaskControls() {
  const ticked = taskSelected.size;
  const targets = taskTargets().length;
  showSelectAll(tasksPane, ticked, tasks.size);
  taskBulk.hidden = targets === 0;
  taskCount.textContent = `${targets} selected`;
  for (const control of taskBulk.querySelectorAll("button, select, input")) control.disabled = taskBusy;
}

function chooseTask(id, checked, range) {
  tick(tasksPane, taskSelected, id, checked, range ? taskAnchor : null);
  taskAnchor = id;
  renderTaskControls();
}

function taskTargets() {
  return targetIds(taskSelected, highlightedRow(taskList)).map((id) => tasks.get(id)).filter(Boolean);
}

function renderTasks() {
  const grid = layout === "grid";
  taskList.hidden = grid;
  taskGridRoot.hidden = !grid;
  if (grid) {
    taskList.replaceChildren();
    taskGrid.render([...tasks.values()]);
  } else {
    taskGrid.clear();
    taskList.replaceChildren(...[...tasks.values()].map(taskRow));
  }
  renderTaskControls();
}

async function loadTasks(offset = 0) {
  const request = ++tasksRequest;
  const query = filterQuery(taskFilters);
  query.set("offset", offset);
  // The grid edits the notes, so they are read whole.
  query.set("notes", "true");
  tasksStatus.textContent = "Loading…";
  tasksMore.hidden = true;
  if (offset === 0) loadFacets();
  try {
    const page = await api(`/api/tasks?${query}`);
    if (request !== tasksRequest) return;
    if (offset === 0) tasks.clear();
    for (const item of page.items) tasks.set(item.id, item);
    if (offset === 0) {
      for (const id of taskSelected) if (!tasks.has(id)) taskSelected.delete(id);
    }
    tasksNext = page.next;
    tasksMore.hidden = tasksNext === null;
    renderTasks();
    tasksStatus.textContent = tasks.size ? shownText(tasks.size, tasksNext)
      : "No tasks here. Use Pull tasks to fetch them from a mailbox with the Task scope.";
  } catch (error) {
    if (request !== tasksRequest) return;
    tasksStatus.textContent = `Could not load: ${error.message}`;
  }
}

async function loadTaskMailboxes() {
  try {
    taskMailboxes = (await api("/api/control/mailboxes")).filter(({ scopes }) => scopes?.includes("Task"));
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
  renderTaskControls();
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
  const cancel = button("Cancel", closeTask);
  cancel.dataset.cancel = "";
  buttons.append(save, cancel);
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
      if (Object.keys(task).length === 0) {
        if (await saveTypedTags(taskDetail)) closeTask();
        return;
      }
    }
    save.disabled = true;
    const change = record ? { action: "update", id: record.id, task }
      : { action: "create", mailbox: mailbox.value, ...(list.value && { listId: list.value }), task };
    // Tags typed below are saved too, so closing does not lose them.
    if (await changeTask(change) && await saveTypedTags(taskDetail)) closeTask();
    else save.disabled = false;
  });
  return form;
}

function showTask(record) {
  usePopup(taskDetail);
  taskDetail.hidden = false;
  taskDetail.replaceChildren(closeButton(closeTask), element("h2", record ? "Edit task" : "New task"),
    ...(record ? [element("p", `${record.mailbox.name} · ${record.data.list?.name}`, "about")] : []),
    taskForm(record), ...(record ? [tagsForm("task", record, (tags) => {
      const item = tasks.get(record.id);
      if (!item) return;
      tasks.set(record.id, { ...item, tags });
      renderTasks();
      refreshSide();
    })] : []));
  taskDetail.scrollTop = 0;
}

async function openTask(id) {
  const request = ++taskDetailRequest;
  await saves.settled();
  if (request !== taskDetailRequest) return;
  usePopup(taskDetail);
  taskShown = id;
  taskList.querySelector("[aria-current]")?.removeAttribute("aria-current");
  taskList.querySelector(`.item[data-id="${CSS.escape(id)}"]`)?.setAttribute("aria-current", "true");
  renderTaskControls();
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
  showSelectAll(spamPane, ticked, spamItems.size);
  const chosen = spamTargets().length;
  spamBulk.hidden = chosen === 0;
  spamCount.textContent = `${chosen} selected`;
  for (const control of spamBulk.querySelectorAll(".bulk-tags input, .bulk-tags button")) control.disabled = spamBusy;
  spamCheck.textContent = chosen ? `Check ${chosen} with spam agent` : "Check new with spam agent";
  spamCheck.disabled = spamBusy;
  for (const { button: control, label } of Object.values(SPAM_CHANGES)) {
    control.textContent = chosen ? `${label} (${chosen})` : label;
    control.disabled = spamBusy || chosen === 0;
  }
}

function spamRow(item) {
  spamItems.set(item.id, item);
  const entry = button(undefined, () => openSpam(item.id), "item");
  entry.dataset.id = item.id;
  const tags = element("span", undefined, "tags");
  tags.append(verdictTag(item.label), accountTag({ mailbox: item.mailbox, type: "email" }), senderName(item),
    ...appTags(item));
  const meta = element("span", undefined, "meta");
  meta.append(tags, element("time", when(item.dateTime)));
  entry.append(meta, element("strong", item.subject || "(no subject)"),
    ...(item.reason ? [element("span", item.reason, "about")] : []));
  if (item.id === spamShown) entry.setAttribute("aria-current", "true");
  return listLine(item.id, entry, spamSelected.has(item.id), item.subject || "(no subject)", chooseSpam, () => {
    popUp(spamDetail);
    openSpam(item.id);
  });
}

function chooseSpam(id, checked, range) {
  tick(spamPane, spamSelected, id, checked, range ? spamAnchor : null);
  spamAnchor = id;
  renderSpamControls();
}

function renderSpam() {
  const grid = layout === "grid";
  spamList.hidden = grid;
  spamGridRoot.hidden = !grid;
  if (grid) {
    spamList.replaceChildren();
    spamGrid.render([...spamItems.values()]);
  } else {
    spamGrid.clear();
    spamList.replaceChildren(...[...spamItems.values()].map(spamRow));
  }
  renderSpamControls();
}

// The label is only saved here; the mailbox is not changed.
const SPAM_NOTE = { name: "you", reasoning: "Set in the web app." };

async function setSpamLabel(id, label) {
  await api("/api/spam-labels", { id, label, agent: SPAM_NOTE });
  const item = spamItems.get(id);
  if (item) spamItems.set(id, { ...item, label, reason: SPAM_NOTE.reasoning });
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
    loadFacets();
  }
  try {
    const page = await api(`/api/spam?${query}`);
    if (request !== spamRequest) return;
    for (const item of page.items) spamItems.set(item.id, item);
    if (offset === 0) {
      for (const id of spamSelected) if (!spamItems.has(id)) spamSelected.delete(id);
    }
    spamNext = page.next;
    spamMore.hidden = spamNext === null;
    renderSpam();
    spamStatus.textContent = spamItems.size ? shownText(spamItems.size, spamNext)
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

function showSpam(record, typed) {
  const { data, agent } = record;
  const close = closeButton(closeSpam);
  const verdict = element("p");
  const showVerdict = (review) => verdict.replaceChildren(verdictTag(review?.label),
    ...(review ? [` ${review.reasoning}`] : []));
  showVerdict(agent);
  const label = element("select");
  label.append(new Option("Not checked", ""), new Option("Spam", "Spam"), new Option("Normal", "Normal"));
  label.options[0].disabled = true;
  label.value = agent?.label ?? "";
  label.addEventListener("change", async () => {
    try {
      await setSpamLabel(record.id, label.value);
      showVerdict({ label: label.value, ...SPAM_NOTE });
      renderSpam();
      refreshSide();
      toast("Saved.");
    } catch (error) {
      toast(error.message);
    }
  });
  const move = button("Not spam", () => changeSpam("notSpam", [record.id], data.subject));
  move.title = "Report this email as not spam, and move it to your Inbox";
  const gmail = record.mailbox.provider === "gmail";
  // The link a pull saves opens All Mail, which leaves spam out, in whichever account is first.
  const webLink = gmail
    ? `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(record.mailbox.address)}` +
      `#spam/${encodeURIComponent(record.sourceId)}`
    : data.webLink;
  const report = button("Report phishing", () => {
    // Gmail lets no app report phishing, so it is done there.
    if (gmail) window.open(webLink, "_blank", "noopener,noreferrer");
    else changeSpam("reportPhishing", [record.id], data.subject);
  }, "danger");
  report.title = gmail ? "Open this email in Gmail, to report it there"
    : "Report this email to Microsoft, and move it to Deleted Items";
  const remove = button("Delete", () => changeSpam("deleteSpam", [record.id], data.subject), "danger");
  remove.title = "Move this email to Deleted Items or Trash";
  const check = button("Check with spam agent", () => checkSpam([record.id]));
  const actions = element("div", undefined, "row");
  actions.append(move, report, remove, check);
  actions.querySelectorAll("button").forEach((node) => { node.disabled = spamBusy; });
  const head = definitions([
    ["Mailbox", `${record.mailbox.name} (${record.mailbox.address})`],
    ["From", person(data.from)],
    ["To", (data.to ?? []).map(person).join(", ")],
    ["Received", when(data.receivedAt)],
    ["Folder", data.folder?.name],
    ["Checked by", agent && [agent.name, agent.model, when(agent.decidedAt)].filter(Boolean).join(" · ")],
  ]);
  const parts = [close, element("h2", data.subject || "(no subject)"), verdict, actions,
    ...(gmail ? [element("p", "To report phishing, Gmail needs you to do it there: in the opened email, choose " +
      "More ⋮, then Report phishing.", "about")] : []),
    labelled("Label", label), tagsForm("spam", record, (tags) => {
      const item = spamItems.get(record.id);
      if (!item) return;
      spamItems.set(record.id, { ...item, tags });
      renderSpam();
      refreshSide();
    }, typed), head];
  if (webLink?.startsWith("https://")) {
    const link = element("a", "Open in mailbox");
    link.href = webLink;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    parts.push(link);
  }
  parts.push(element("pre", data.body || data.preview || "", "body"));
  spamDetail.replaceChildren(...parts);
}

async function openSpam(id) {
  const request = ++spamDetailRequest;
  await saves.settled();
  if (request !== spamDetailRequest) return;
  usePopup(spamDetail);
  spamShown = id;
  spamList.querySelector("[aria-current]")?.removeAttribute("aria-current");
  spamList.querySelector(`[data-id="${CSS.escape(id)}"]`)?.setAttribute("aria-current", "true");
  renderSpamControls();
  // It is read again after the agent's check, under tags that may be typed.
  const typed = typedTags(spamDetail, id);
  spamDetail.hidden = false;
  spamDetail.replaceChildren(element("p", "Loading…"));
  try {
    const record = await api(`/api/spam/${id}`);
    if (request !== spamDetailRequest || spamShown !== id) return;
    showSpam(record, typed);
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
  if (spamBusy || !await readyForBulk(spamGrid, spamBulkStatus) || spamBusy) return;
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
  if (spamBusy || !await readyForBulk(spamGrid, spamBulkStatus) || spamBusy) return;
  spamBulkStatus.textContent = "";
  // Gmail lets no app report phishing, so its emails are left to be reported there.
  const inGmail = action === "reportPhishing"
    ? ids.filter((id) => spamItems.get(id)?.mailbox.provider === "gmail") : [];
  const left = inGmail.length && `${inGmail.length} Gmail not reported: open each one and choose Report phishing.`;
  ids = ids.filter((id) => !inGmail.includes(id));
  if (!ids.length) {
    spamAgentStatus.textContent = left;
    return;
  }
  if (change.question) {
    const title = spamItems.get(ids[0])?.subject ?? subject;
    const what = ids.length === 1 ? `"${title || "(no subject)"}"` : `${ids.length} emails`;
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
    left,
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
const flatten = ({ data, ...rest }) => ({ ...rest, ...data, sender: data.from, endTime: data.end });

/** Shows an item's new values in the list or grid. While more saves of it wait, the grid keeps what it has. */
function updateItem(item) {
  if (!items.has(item.id)) return;
  items.set(item.id, item);
  if (layout === "grid") {
    if (!saves.more(item.id)) itemsGrid.update(item);
    return;
  }
  const old = rowFor(item.id);
  if (!old) return;
  const current = old.querySelector("[aria-current]");
  old.replaceWith(row(item));
  if (current) highlight(item.id);
  // The old row may have held the panel.
  placeDetail();
}

function replaceRow(record) {
  updateItem(flatten(record));
  if (shownId === record.id && !detail.hidden) show(record);
}

function removeRow(id) {
  if (shownId === id) detail.hidden = true;
  selected.delete(id);
  if (!items.delete(id)) return;
  rowFor(id)?.remove();
  itemsGrid.remove(id);
  placeDetail();
  groupList();
  // The following page starts one item earlier now.
  if (next !== null) next--;
  status.textContent = items.size ? shownText(items.size, next) : "Nothing found.";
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

/** Row saves are waited for, and a failed one stops a bulk action until it is fixed. */
async function readyForBulk(grid, say) {
  await saves.settled();
  if (!grid.hasFailed()) return true;
  say.textContent = "Fix the row that was not saved first.";
  // Also seen over a popup.
  toast(say.textContent);
  return false;
}

/** Runs each target's change in turn, so one failure does not stop the others, and says how it went.
 * Gives how many failed. */
async function eachTarget(targets, say, change) {
  const failures = [];
  let queued = 0;
  for (const [index, target] of targets.entries()) {
    say.textContent = `Saving ${index + 1} of ${targets.length}…`;
    try {
      // True when the change is still in the queue.
      if (await change(target)) queued++;
    } catch (error) {
      failures.push(error.message);
    }
  }
  const done = targets.length - failures.length - queued;
  say.textContent = [
    done && `${done} done.`,
    queued && `${queued} queued; will be applied shortly.`,
    failures.length && `${failures.length} failed: ${failures[0]}`,
  ].filter(Boolean).join(" ");
  return failures.length;
}

/** Unticks a changed row, so that the next change takes only what is ticked for it. Failed ones stay ticked. */
function untick(pane, ticked, id) {
  ticked.delete(id);
  for (const box of pane.querySelectorAll(`[data-row="${CSS.escape(id)}"] input.pick`)) box.checked = false;
}

/** Sends each target's changes in turn. `change` is one, or gives those of a target. */
async function bulkAct(targets, change) {
  if (bulkBusy || targets.length === 0) return;
  bulkBusy = true;
  renderBulk();
  if (await readyForBulk(itemsGrid, bulkStatus)) {
    await eachTarget(targets, bulkStatus, async ({ id, type }) => {
      // Read again, as saves made since may have changed it.
      const target = items.get(id) ?? targets.find((each) => each.id === id);
      let waiting = false;
      for (const each of typeof change === "function" ? await change(target) : [change]) {
        const result = await api("/api/actions", { type, id, ...each });
        if (result.item) replaceRow(result.item);
        else if (result.deleted) removeRow(id);
        else waiting = true;
      }
      untick(listPane, selected, id);
      return waiting;
    });
    refreshSide();
  }
  bulkBusy = false;
  renderBulk();
}

/** The move of an email to the folder of this name in its own mailbox, unless it is there. */
async function moveTo(item, name) {
  const { folders } = await mailboxChoices(item.mailbox.name);
  const folder = folders.find((each) => each.name.toLowerCase() === name.toLowerCase())
    ?? (name.toLowerCase() === "drawer" && folders.find((each) => each.name.toLowerCase().endsWith("/drawer")));
  if (!folder) throw new Error(`${item.mailbox.name} has no folder ${name}.`);
  return folder.id === item.folder?.id ? [] : [{ action: "move", folderId: folder.id }];
}

// The kinds of list that take tags: what is ticked, and how a row is shown with its new tags.
const TAGGED = {
  items: {
    grid: () => itemsGrid, status: () => bulkStatus, type: (item) => item.type, data: () => items,
    update: (item) => updateItem(item), busy: () => bulkBusy,
    untick: (id) => untick(listPane, selected, id),
    hold: (busy) => { bulkBusy = busy; renderBulk(); },
  },
  tasks: {
    grid: () => taskGrid, status: () => taskBulkStatus, type: () => "task", data: () => tasks,
    update: (item) => { tasks.set(item.id, item); renderTasks(); }, busy: () => taskBusy,
    untick: (id) => untick(tasksPane, taskSelected, id),
    hold: (busy) => { taskBusy = busy; renderTaskControls(); },
  },
  spam: {
    grid: () => spamGrid, status: () => spamBulkStatus, type: () => "spam", data: () => spamItems,
    update: (item) => { spamItems.set(item.id, item); renderSpam(); }, busy: () => spamBusy,
    untick: (id) => untick(spamPane, spamSelected, id),
    hold: (busy) => { spamBusy = busy; renderSpamControls(); },
  },
};

/** What a kind of list's bulk bar acts on. */
function targetsOf(kind) {
  if (kind === "tasks") return taskTargets();
  if (kind === "spam") return spamTargets().map((id) => spamItems.get(id)).filter(Boolean);
  return selection();
}

/** Adds or removes tags on each target, given as {add} or {remove}. */
async function bulkTags(kind, targets, change) {
  const list = TAGGED[kind];
  if (list.busy() || targets.length === 0) return;
  if (!(change.add ?? change.remove).length) {
    list.status().textContent = "Enter a tag.";
    return;
  }
  list.hold(true);
  let failed = true;
  if (await readyForBulk(list.grid(), list.status())) {
    failed = await eachTarget(targets, list.status(), async (target) => {
      const { tags } = await api("/api/tags", { type: list.type(target), id: target.id, ...change });
      const item = list.data().get(target.id);
      if (item) list.update({ ...item, tags });
      list.untick(target.id);
    });
    refreshSide();
  }
  list.hold(false);
  return !failed;
}

/** Saves a grid cell, after the row's earlier saves. `send` gives how to show the result. */
function saveRow(grid, id, failed, saved, send) {
  saves.add(id, async () => {
    try {
      const { queued, apply } = await send();
      // Before the row is redrawn, so it shows what is now saved.
      grid.mark(id, saved);
      apply?.();
      toast(queued ? "Queued; it will be applied shortly." : "Saved.");
      refreshSide();
    } catch (error) {
      grid.mark(id, failed, error.message);
      toast(error.message);
    }
  });
}

/** Makes a row's changes in its mailbox or To Do, one after another. */
async function runChanges(type, id, changes, apply) {
  let queued = false;
  let record;
  for (const change of changes) {
    const reply = await api("/api/actions", { type, id, ...change });
    if (reply.item) record = reply.item;
    else queued = true;
  }
  return { queued, apply: record && (() => apply(record)) };
}

/** Saves the tags typed in a row, unless they have changed since the row was read. */
async function saveTags(type, data, item, tags, update) {
  // A search may have left the item out of the list while it was being edited.
  const latest = () => data.get(item.id) ?? item;
  const saved = await api("/api/tags", { type, id: item.id, tags, was: latest().tags ?? [] });
  return { apply: () => update({ ...latest(), tags: saved.tags }) };
}

const CALENDAR_FIELDS = ["title", "start", "end", "location"];

/** The event as a calendar grid row now has it. */
function rowEvent(item, control) {
  const cells = control.closest("tr");
  const value = (field) => cells.querySelector(`[data-field="${field}"]`).dataset.saved;
  const utc = (time) => (time ? `${new Date(time).toISOString().slice(0, 19)}Z` : "");
  const day = (date) => (date ? `${date}T00:00:00Z` : "");
  return {
    subject: value("title"),
    location: value("location"),
    isAllDay: Boolean(item.isAllDay),
    start: item.isAllDay ? day(value("start")) : utc(value("start")),
    end: item.isAllDay ? value("end") && addDays(day(value("end")), 1) : utc(value("end")),
  };
}

function commitItem(item, field, control) {
  const { id, type } = item;
  const value = control.dataset.saved;
  // An event is saved whole, so saving any of its fields saves them all.
  const whole = type === "calendar" && field !== "tags";
  // Read now, as the row may be redrawn before the save runs.
  const event = whole ? rowEvent(item, control) : undefined;
  saveRow(itemsGrid, id, [field], whole ? CALENDAR_FIELDS : [field], () => {
    if (field === "tags") return saveTags(type, items, item, parseTags(value), updateItem);
    const latest = items.get(id) ?? item;
    const changes = whole ? [{ action: "update", event }]
      : field === "category" ? categoryChanges(latest, value)
      : field === "folder" ? (value === latest.folder?.id ? [] : [{ action: "move", folderId: value }])
      : [{ action: field, value: value === "true" }];
    return runChanges(type, id, changes, replaceRow);
  });
}

const flattenTask = ({ id, mailbox, dateTime, tags, data }) => ({
  id, mailbox, dateTime, tags, subject: data.subject, list: data.list, isCompleted: data.isCompleted,
  importance: data.importance, due: data.due, preview: data.body?.slice(0, 200), notes: data.body,
});

function updateTask(item) {
  if (!tasks.has(item.id)) return;
  tasks.set(item.id, item);
  if (!saves.more(item.id)) taskGrid.update(item);
}

function commitTask(item, field, control) {
  const { id } = item;
  const value = control.dataset.saved;
  saveRow(taskGrid, id, [field], [field], () => {
    if (field === "tags") return saveTags("task", tasks, item, parseTags(value), updateTask);
    const change = field === "done" ? { action: "complete", value: value === "true" }
      : { action: "update", task: { [field]: field === "due" ? value || null : value } };
    return runChanges("task", id, [change], (record) => updateTask(flattenTask(record)));
  });
}

function updateSpam(item) {
  if (!spamItems.has(item.id)) return;
  spamItems.set(item.id, item);
  if (!saves.more(item.id)) spamGrid.update(item);
}

function commitSpam(item, field, control) {
  const { id } = item;
  const value = control.dataset.saved;
  saveRow(spamGrid, id, [field], [field], async () => {
    if (field === "tags") return saveTags("spam", spamItems, item, parseTags(value), updateSpam);
    await setSpamLabel(id, value);
    return { apply: () => spamItems.has(id) && updateSpam(spamItems.get(id)) };
  });
}

/** Labels spam emails by hand, as when they are dropped on a label. */
async function bulkLabel(ids, label) {
  if (spamBusy) return;
  holdSpam("Saving…");
  if (await readyForBulk(spamGrid, spamBulkStatus)) {
    await eachTarget(ids, spamBulkStatus, (id) => setSpamLabel(id, label));
  }
  spamAgentStatus.textContent = "";
  await releaseSpam();
}

// The cells of the grids. Those with "data-field" are saved when changed.
function textInput(field, value, label, type = "text") {
  const node = element("input");
  node.type = type;
  node.value = value ?? "";
  node.dataset.field = field;
  node.setAttribute("aria-label", label);
  node.autocomplete = "off";
  return node;
}

function selectInput(field, options, value, label) {
  const node = element("select");
  node.append(...options.map(([option, text]) => new Option(text, option)));
  node.value = value;
  node.dataset.field = field;
  node.setAttribute("aria-label", label);
  return node;
}

/** A tick box, or with a symbol a button that is pressed or not. */
function toggleInput(field, checked, label, symbol) {
  const box = element("input");
  box.type = "checkbox";
  box.checked = checked;
  box.dataset.field = field;
  box.setAttribute("aria-label", label);
  const node = element("label", undefined, symbol ? `toggle symbol ${field}` : "toggle");
  node.title = label;
  node.append(box, ...(symbol ? [element("span", symbol)] : []));
  return node;
}

/**
 * A link that opens a row's item, and by which the row is dragged onto the navigation. It shows a
 * symbol, or an email's subject.
 */
function openIcon(item, symbol, onOpen) {
  const link = element("a", symbol, "open");
  link.href = location.hash || "#";
  link.draggable = true;
  link.dataset.drag = item.id;
  link.title = "Open, or drag onto the navigation";
  link.setAttribute("aria-label", `Open ${item.subject || "(no subject)"}`);
  link.addEventListener("click", (event) => {
    event.preventDefault();
    onOpen();
  });
  return link;
}

const openColumn = (symbol, onOpen) => ({
  key: "open", label: "Open", className: "narrow", cell: (item) => openIcon(item, symbol, () => onOpen(item)),
});
const subjectColumn = (cell) => ({
  key: "title", label: "Subject", className: "title", value: (item) => item.subject, cell,
});
const fromColumn = {
  key: "from", label: "From", value: (item) => item.sender?.name || item.sender?.address, cell: senderName,
};
const receivedColumn = {
  key: "date", label: "Received", value: (item) => item.dateTime, cell: (item) => element("time", when(item.dateTime)),
};
const mailboxColumn = {
  key: "mailbox", label: "Mailbox", value: (item) => item.mailbox.address || item.mailbox.name, cell: accountTag,
};
const textColumn = (key, label, value) => ({ key, label, value, cell: (item) => element("span", value(item)) });
const tagsColumn = {
  key: "tags", label: "Tags", className: "tags-cell", value: (item) => (item.tags ?? []).join(", "),
  cell: (item) => Object.assign(textInput("tags", (item.tags ?? []).join(", "), "Tags"), { maxLength: 1100 }),
};

const triageLabel = (item) => TRIAGE_LABELS.find((label) =>
  item.categories?.some((name) => name.toLowerCase() === label.toLowerCase())) ?? "";

/** A choice of the email's mailbox folders, with only its own until they are read. */
function folderSelect(item) {
  const current = item.folder ?? { id: "", name: "Inbox" };
  const select = selectInput("folder", [[current.id, current.name]], current.id, "Folder");
  mailboxChoices(item.mailbox.name).then(({ folders }) => {
    const chosen = select.value;
    const match = folders.find((folder) => folder.id === current.id)
      ?? folders.find((folder) => folder.name === current.name);
    const options = folders.map((folder) => new Option(folder.name, folder === match ? current.id : folder.id));
    if (!match) options.unshift(new Option(current.name, current.id));
    select.replaceChildren(...options);
    select.value = chosen;
  }).catch(() => {});
  return select;
}

function emailColumns() {
  return [
    {
      key: "flag", label: "Flag", heading: "⚑", className: "narrow flag-cell",
      value: (item) => (item.isFlagged ? "0" : "1"),
      cell: (item) => toggleInput("flag", Boolean(item.isFlagged), "Flag", "⚑"),
    },
    mailboxColumn,
    subjectColumn((item) => {
      const link = openIcon(item, item.subject || "(no subject)", () => openInPopup(item));
      link.className = item.isRead === false ? "subject unread" : "subject";
      return link;
    }),
    fromColumn,
    receivedColumn,
    // The view of one category or folder hides its column.
    ...(categoryList.querySelectorAll(":checked").length === 1 ? [] : [{
      key: "category", label: "Category", value: triageLabel,
      cell: (item) => [
        selectInput("category", [["", "None"], ...TRIAGE_LABELS.map((label) => [label, label])], triageLabel(item),
          "Category"),
        ...(item.categories ?? []).filter((name) => !TRIAGE_LABELS.includes(name))
          .map((name) => element("span", name, "tag category")),
      ],
    }]),
    ...(filters.elements.folder.value ? [] : [{
      key: "folder", label: "Folder", value: (item) => item.folder?.name ?? "Inbox", cell: folderSelect,
    }]),
    tagsColumn,
  ];
}

function calendarColumns() {
  // An orphan has gone from the calendar, so there is nothing to change there.
  const locked = (item, control) => Object.assign(control, { disabled: isOrphan(item) });
  const times = (field, label, value, date) => ({
    key: field, label, value,
    cell: (item) => locked(item, item.isAllDay
      ? textInput(field, date(item), label, "date")
      : textInput(field, localInput(value(item)), label, "datetime-local")),
  });
  return [
    openColumn("▦", openInPopup),
    {
      key: "title", label: "Title", className: "title", value: (item) => item.subject,
      cell: (item) => [
        locked(item, Object.assign(textInput("title", item.subject, "Title"), { maxLength: 255 })),
        ...(isOrphan(item) ? [element("span", "Orphan", "tag category")] : []),
        ...(item.isCancelled ? [element("span", "Cancelled", "tag")] : []),
      ],
    },
    times("start", "Starts", (item) => item.dateTime, (item) => item.dateTime.slice(0, 10)),
    // An all-day event is shown with its last day, not the midnight after it.
    times("end", "Ends", (item) => item.endTime, (item) => addDays(item.endTime, -1).slice(0, 10)),
    textColumn("allDay", "All day", (item) => (item.isAllDay ? "Yes" : "")),
    {
      key: "location", label: "Location", value: (item) => item.location,
      cell: (item) => locked(item, Object.assign(textInput("location", item.location, "Location"), { maxLength: 255 })),
    },
    textColumn("calendar", "Calendar", (item) => item.calendar?.name),
    mailboxColumn,
    tagsColumn,
  ];
}

const IMPORTANCE = [["low", "Low"], ["normal", "Normal"], ["high", "High"]];

function taskColumns() {
  return [
    openColumn("☑", (item) => openTaskPopup(item.id)),
    {
      key: "title", label: "Title", className: "title", value: (item) => item.subject,
      cell: (item) => Object.assign(textInput("title", item.subject, "Title"), { maxLength: 255 }),
    },
    {
      key: "done", label: "Done", className: "narrow", value: (item) => (item.isCompleted ? "1" : "0"),
      cell: (item) => toggleInput("done", Boolean(item.isCompleted), "Done", "✓"),
    },
    { key: "due", label: "Due", value: (item) => item.due, cell: (item) => textInput("due", item.due, "Due", "date") },
    {
      key: "importance", label: "Importance",
      value: (item) => String(IMPORTANCE.findIndex(([value]) => value === item.importance)),
      cell: (item) => selectInput("importance", IMPORTANCE, item.importance ?? "normal", "Importance"),
    },
    {
      key: "notes", label: "Notes", className: "notes", value: (item) => item.notes,
      cell: (item) => {
        const node = element("textarea");
        Object.assign(node, { rows: 1, maxLength: 20_000, value: item.notes ?? "" });
        node.dataset.field = "notes";
        node.setAttribute("aria-label", "Notes");
        return node;
      },
    },
    textColumn("list", "List", (item) => item.list?.name),
    mailboxColumn,
    tagsColumn,
  ];
}

function spamColumns() {
  return [
    openColumn("✉", (item) => openSpamPopup(item.id)),
    subjectColumn((item) => {
      const node = element("span", item.subject || "(no subject)");
      node.title = item.reason ?? "";
      return node;
    }),
    fromColumn,
    receivedColumn,
    mailboxColumn,
    ...(spamFilters.elements.label.value ? [] : [{
      key: "label", label: "Label", value: (item) => item.label,
      cell: (item) => {
        const select = selectInput("label", [["", "Not checked"], ["Spam", "Spam"], ["Normal", "Normal"]],
          item.label ?? "", "Label");
        select.options[0].disabled = true;
        return select;
      },
    }]),
    tagsColumn,
  ];
}

function openTaskPopup(id) {
  popUp(taskDetail);
  openTask(id);
}

function openSpamPopup(id) {
  popUp(spamDetail);
  openSpam(id);
}

const itemsGrid = createGrid(itemsGridRoot, {
  name: () => filters.elements.type.value,
  columns: () => (filters.elements.type.value === "calendar" ? calendarColumns() : emailColumns()),
  selected, onCommit: commitItem, onEdit: (id) => items.has(id) && openInPopup(items.get(id)),
  onRender: () => renderBulk(),
});
const taskGrid = createGrid(taskGridRoot, {
  name: () => "tasks", columns: taskColumns, selected: taskSelected, onCommit: commitTask, onEdit: openTaskPopup,
  onRender: () => renderTaskControls(),
});
const spamGrid = createGrid(spamGridRoot, {
  name: () => "spam", columns: spamColumns, selected: spamSelected, onCommit: commitSpam, onEdit: openSpamPopup,
  onRender: () => renderSpamControls(),
});
const popup = createPopup(popupDialog, ask);
// Dragging a ticked row takes all the ticked rows.
const sidePanel = createSide(side, sideSplitter, (id) => {
  const ticked = !tasksPage.hidden ? taskSelected : !spamPage.hidden ? spamSelected : selected;
  return ticked.has(id) ? [...ticked] : [id];
});

function renderItems() {
  const grid = layout === "grid";
  list.hidden = grid;
  itemsGridRoot.hidden = !grid;
  // Taken out before the rows go.
  if (list.contains(detail)) splitter.after(detail);
  if (grid) {
    list.replaceChildren();
    itemsGrid.render([...items.values()]);
  } else {
    itemsGrid.clear();
    list.replaceChildren(...[...items.values()].map(row));
    groupList();
  }
  placeDetail();
  renderBulk();
}

function setLayout(value) {
  if (value === layout) return;
  layout = value;
  localStorage.setItem("layout", value);
  // A record open beside a list closes, unless it holds changes, which move to the popup.
  for (const [panel, close] of [[detail, closeDetail], [taskDetail, closeTask], [spamDetail, closeSpam]]) {
    if (panel.hidden) continue;
    if (panel.querySelector("form[data-dirty]")) popUp(panel);
    else close();
  }
  showLayout();
  renderItems();
  renderTasks();
  renderSpam();
}

// The navigation panel, for the page shown. Its counts come from the server, so they cover every page of a list.
const facets = {};
// The folder names of each mailbox, once read.
const folderNames = new Map();
let facetRequest = 0;
let sideTimer;

function currentList() {
  if (!tasksPage.hidden) return "tasks";
  if (!spamPage.hidden) return "spam";
  return agendaPage.hidden ? undefined : filters.elements.type.value;
}

function itemsQuery() {
  const query = filterQuery(filters);
  // Emails are looked back over, and events ahead.
  const days = chosenDays(filters, filters.elements.type.value === "calendar");
  if (days) for (const [name, value] of Object.entries(rangeQuery(...days))) query.set(name, value);
  return query;
}

async function loadFacets() {
  const current = currentList();
  if (!current) return;
  const request = ++facetRequest;
  renderSide();
  const kind = current === "tasks" || current === "spam" ? current : "items";
  const query = kind === "items" ? itemsQuery() : filterQuery(kind === "tasks" ? taskFilters : spamFilters);
  try {
    const found = await api(`/api/facets/${kind}?${query}`);
    if (request !== facetRequest) return;
    facets[current] = found;
  } catch {
    // The entries still filter, without counts.
    if (request !== facetRequest) return;
    delete facets[current];
  }
  renderSide();
}

function refreshSide() {
  clearTimeout(sideTimer);
  sideTimer = setTimeout(loadFacets, 500);
}

const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();
const countOf = (counts, name) => counts && (counts.find((each) => sameName(each.name, name))?.count ?? 0);

function tagSection(found, chosen, choose, drop) {
  const names = found?.tags.map(({ name }) => name) ?? [];
  if (chosen && !names.some((name) => sameName(name, chosen))) names.push(chosen);
  return {
    key: "tags", title: "Tags", entries: [
      { label: "All tags", current: !chosen, choose: () => choose("") },
      ...names.map((name) => ({
        label: name, count: countOf(found?.tags, name), current: Boolean(chosen) && sameName(name, chosen),
        choose: () => choose(chosen && sameName(name, chosen) ? "" : name), drop: (ids) => drop(name, ids),
      })),
    ],
  };
}

const itemsFor = (ids) => ids.map((id) => items.get(id)).filter(Boolean);

function folderSection(found) {
  const chosen = filters.elements.folder.value;
  const mailbox = new FormData(filters).get("mailbox");
  // One mailbox lists all its folders, also those with nothing saved.
  const single = mailbox && !mailbox.startsWith(GROUP_PREFIX) ? mailbox : undefined;
  if (single && !folderNames.has(single)) {
    folderNames.set(single, []);
    mailboxChoices(single).then(({ folders }) => {
      folderNames.set(single, folders.map(({ name }) => name));
      renderSide();
    }).catch(() => folderNames.delete(single));
  }
  const names = [...(folderNames.get(single) ?? [])];
  for (const name of [...(found?.folders ?? []).map((each) => each.name), ...(chosen ? [chosen] : [])]) {
    if (!names.some((each) => sameName(each, name))) names.push(name);
  }
  const choose = (name) => {
    filters.elements.folder.value = name;
    filtersChanged(0);
  };
  return {
    key: "folders", title: "Folders", entries: [
      { label: "All folders", current: !chosen, choose: () => choose("") },
      ...names.map((name) => ({
        label: name.split("/").at(-1), title: name, depth: name.split("/").length - 1,
        count: countOf(found?.folders, name), current: Boolean(chosen) && sameName(name, chosen),
        choose: () => choose(name), drop: (ids) => bulkAct(itemsFor(ids), (item) => moveTo(item, name)),
      })),
    ],
  };
}

function categorySection(found) {
  const chosen = [...categoryList.querySelectorAll(":checked")].map((box) => box.value);
  const choose = (name) => {
    for (const box of categoryList.querySelectorAll("input")) box.checked = box.value === name;
    filtersChanged(0);
  };
  return {
    key: "categories", title: "Categories", entries: [
      { label: "All categories", current: !chosen.length, choose: () => choose("") },
      ...[...TRIAGE_LABELS, "None"].map((name) => ({
        label: name === "None" ? "No category" : name, count: countOf(found?.categories, name),
        current: chosen.length === 1 && chosen[0] === name, choose: () => choose(name),
        drop: (ids) => bulkAct(itemsFor(ids), (item) => categoryChanges(item, name === "None" ? "" : name)),
      })),
    ],
  };
}

function labelSection(found) {
  const chosen = spamFilters.elements.label.value;
  const choose = (label) => {
    spamFilters.elements.label.value = label;
    spamFiltersChanged();
  };
  return {
    key: "labels", title: "Labels", entries: [
      { label: "All labels", current: !chosen, choose: () => choose("") },
      ...[["Spam", "Spam"], ["Normal", "Normal"], ["none", "Not checked"]].map(([value, label]) => ({
        label, count: countOf(found?.labels, value), current: chosen === value, choose: () => choose(value),
        // A label cannot be taken off again.
        ...(value !== "none" && { drop: (ids) => bulkLabel(ids, value) }),
      })),
    ],
  };
}

function renderSide() {
  const current = currentList();
  if (!current) return;
  const found = facets[current];
  const tags = (kind, form, changed) => tagSection(found, form.elements.tag.value,
    (name) => {
      form.elements.tag.value = name;
      changed();
    },
    (name, ids) => bulkTags(kind, ids.map((id) => TAGGED[kind].data().get(id)).filter(Boolean), { add: [name] }));
  sidePanel.render(
    current === "tasks" ? [tags("tasks", taskFilters, taskFiltersChanged)]
      : current === "spam" ? [labelSection(found), tags("spam", spamFilters, spamFiltersChanged)]
      : [...(current === "email" ? [folderSection(found), categorySection(found)] : []),
        tags("items", filters, () => filtersChanged(0))]);
}

/** Puts the navigation panel in the page shown. */
function placeSide() {
  const home = !tasksPage.hidden ? tasksPage.querySelector(".split")
    : !spamPage.hidden ? spamPage.querySelector(".split")
    : agendaPage.hidden ? undefined : agendaPage.querySelector("main");
  if (home && side.parentElement !== home) home.prepend(side, sideSplitter);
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
  if (popup.holds(detail)) {
    underRow = false;
    return;
  }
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
  if (detail.hidden || popup.holds(detail)) return;
  if (list.contains(detail)) detail.parentElement.scrollIntoView();
  else if (narrow.matches && viewing()) detail.scrollIntoView();
}

/** Shows the calendar in place of the filters and list on the View sub tab. */
function showLayout() {
  const view = viewing();
  agendaPage.classList.toggle("viewing", view);
  agendaPage.classList.toggle("gridded", layout === "grid" && !view);
  for (const page of [tasksPage, spamPage]) page.classList.toggle("gridded", layout === "grid");
  agendaHeader.hidden = view;
  listPane.hidden = view;
  calendarPane.hidden = !view;
  for (const tab of calendarTabs.children) tab.setAttribute("aria-selected", tab.dataset.tab === calendarTab);
  for (const toggle of document.querySelectorAll("[data-layout]")) {
    toggle.setAttribute("aria-pressed", toggle.dataset.layout === layout);
  }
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
  const query = itemsQuery();
  query.set("offset", offset);
  status.textContent = "Loading…";
  more.hidden = true;
  if (offset === 0) {
    items.clear();
    // The grid keeps its rows until the new ones arrive, so a cell being edited is not taken away.
    if (layout === "list") {
      // Taken out before the rows go.
      if (list.contains(detail)) splitter.after(detail);
      list.replaceChildren();
    }
    renderBulk();
    loadFacets();
  }
  try {
    const page = await api(`/api/items?${query}`);
    if (request !== listRequest) return;
    for (const item of page.items) items.set(item.id, item);
    const wasUnderRow = underRow;
    next = page.next;
    renderItems();
    if (wasUnderRow && narrow.matches && !underRow) {
      // Its row has gone, so the record closes with it.
      detailRequest++;
      shownId = null;
      detail.hidden = true;
    } else if (!wasUnderRow) {
      scrollToDetail();
    }
    // The rows are new, so the open record's is highlighted again.
    if (!detail.hidden && !popup.holds(detail)) highlight(openId);
    if (offset === 0) {
      for (const id of selected) if (!items.has(id)) selected.delete(id);
    }
    renderBulk();
    more.hidden = next === null;
    status.textContent = items.size ? shownText(items.size, next) : "Nothing found.";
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
  const trigger = agendaPage.querySelector(`[popovertarget="menu-${name}"]`).cloneNode(true);
  const menu = agendaPage.querySelector(`#menu-${name}`).cloneNode(true);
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

/**
 * The app's own tags of a saved record, edited and saved apart from the rest. `typed` is what had been
 * typed but not saved before the record was drawn again.
 */
function tagsForm(type, record, saved, typed) {
  let tags = record.tags ?? [];
  const input = element("input");
  Object.assign(input, { value: typed ?? tags.join(", "), maxLength: 1100, autocomplete: "off" });
  const save = element("button", "Save tags");
  const note = element("span", "", "about");
  note.setAttribute("role", "status");
  const form = element("form", undefined, "row tag-form");
  form.dataset.record = record.id;
  if (typed !== undefined) form.dataset.dirty = "";
  form.append(labelled("Tags", input), save, note);
  input.addEventListener("input", () => { note.textContent = ""; });
  // False if the tags could not be saved.
  async function saveNow() {
    save.disabled = true;
    let done = false;
    try {
      tags = (await api("/api/tags", { type, id: record.id, tags: parseTags(input.value), was: tags })).tags;
      record.tags = tags;
      input.value = tags.join(", ");
      delete form.dataset.dirty;
      note.textContent = "Saved.";
      saved(tags);
      done = true;
    } catch (error) {
      note.textContent = error.message;
      toast(error.message);
    }
    save.disabled = false;
    return done;
  }
  form.addEventListener("submit", (submit) => {
    submit.preventDefault();
    saveNow();
  });
  form.saveTyped = async () => !("dirty" in form.dataset) || saveNow();
  return form;
}

/** The tags typed but not saved for this record, in its open panel. */
const typedTags = (panel, id) =>
  panel.hidden ? undefined : panel.querySelector(`.tag-form[data-dirty][data-record="${id}"] input`)?.value;

/** Saves the typed tags along with the rest of a record's form. False if they could not be. */
const saveTypedTags = async (panel) => await panel.querySelector(".tag-form")?.saveTyped() ?? true;

/** Keeps an item's row in step with tags saved in its open record. */
function itemTagged(id, tags) {
  const item = items.get(id);
  if (!item) return;
  updateItem({ ...item, tags });
  refreshSide();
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
  const typed = typedTags(detail, record?.id);
  detail.dataset.type = "calendar";
  usePopup(detail);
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
    const withCalendar = mailboxes.filter(({ scopes }) => !scopes || scopes.includes("Calendar"));
    mailbox.append(...withCalendar.map((item) => new Option(`${item.name} (${item.address})`, item.name)));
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
  const cancel = button("Cancel", () => { if (record) show(record); else detail.hidden = true; });
  cancel.dataset.cancel = "";
  buttons.append(element("button", record ? "Save" : "Create"), cancel);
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
  // A cross, so that the popup of an edit can be closed as any other.
  detail.replaceChildren(closeButton(() => { detail.hidden = true; }),
    element("h2", record ? "Edit event" : "New event"), ...note, element("p", "", "message"), form,
    ...(record ? [tagsForm("calendar", record, (tags) => itemTagged(record.id, tags), typed)] : []));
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
    // Keys pressed in the frame stay there, so Escape is passed on for a popup to close by.
    page.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      frame.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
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
  // Tags typed but not saved stay typed, as the record is drawn again under them.
  const typed = typedTags(detail, record.id);
  shownId = record.id;
  openId = record.id;
  // An email's popup fills the screen.
  detail.dataset.type = record.type;
  detail.hidden = false;
  highlight(record.id);
  // Placed before it is filled, as moving an email's frame loads it again.
  placeDetail();
  detail.replaceChildren(
    closeButton(() => { detail.hidden = true; }),
    element("h2", record.data.subject || "(no subject)"),
    record.type === "email" ? emailActions(record) : calendarActions(record),
    element("p", message, "message"),
    tagsForm(record.type, record, (tags) => itemTagged(record.id, tags), typed),
    ...recordDetails(record),
  );
  detail.scrollTop = 0;
}

/** Opens a record, or with `edit` an event's form. */
async function open(item, edit = false) {
  const request = ++detailRequest;
  shownId = null;
  openId = item.id;
  detail.dataset.type = item.type;
  // The record is read after the grid's edits to it are saved.
  await saves.settled();
  if (request !== detailRequest) return;
  usePopup(detail);
  highlight(item.id);
  detail.hidden = false;
  detail.replaceChildren(element("p", "Loading…"));
  placeDetail();
  scrollToDetail();
  try {
    const record = await api(`/api/items/${item.type}/${item.id}`);
    if (request !== detailRequest) return;
    show(record);
    if (edit && record.type === "calendar" && !isOrphan(record.data)) eventForm(record);
    scrollToDetail();
  } catch (error) {
    if (request !== detailRequest) return;
    detail.replaceChildren(closeButton(() => { detail.hidden = true; }),
      element("p", `Could not load: ${error.message}`));
  }
}

/** The pencil of a list or grid row. */
function openInPopup(item) {
  popUp(detail);
  open(item, true);
}

function closeDetail() {
  detailRequest++;
  shownId = null;
  openId = null;
  detail.hidden = true;
  list.querySelector("[aria-current]")?.removeAttribute("aria-current");
  calendarView.highlight(null);
  renderBulk();
}

function popUp(panel) {
  popup.open(panel, () => {
    if (panel === detail) {
      splitter.after(detail);
      closeDetail();
    } else if (panel === taskDetail) {
      tasksPage.querySelector(".split").append(taskDetail);
      closeTask();
    } else {
      spamPage.querySelector(".split").append(spamDetail);
      closeSpam();
    }
  });
}

/** The grid has no panel beside it, so there a record opens in the popup. */
function usePopup(panel) {
  if (layout === "grid" && !(panel === detail && viewing())) popUp(panel);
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

/** The tick boxes of what a mailbox is used for. General, who is signed in, is always on. */
function scopeCell({ name, provider, scopes = [] }) {
  const group = element("div", undefined, "scopes");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", `Scope of ${name}`);
  group.append(...["General", "Email", "Calendar", "Task"].map((scope) => {
    const box = element("input");
    box.type = "checkbox";
    box.value = scope;
    box.checked = scope === "General" || scopes.includes(scope);
    const offered = scope !== "Task" || provider === "outlook";
    box.disabled = scope === "General" || !offered;
    box.addEventListener("change", () => saveScopes(name, group, box));
    const label = element("label", ` ${scope}`);
    label.prepend(box);
    if (!offered) label.title = "Tasks are only for Outlook and Hotmail mailboxes";
    return label;
  }));
  const cell = element("td");
  cell.dataset.label = "Scope";
  cell.append(group);
  return cell;
}

async function saveScopes(name, group, box) {
  const scopes = [...group.querySelectorAll(":checked")].map((each) => each.value);
  // One change at a time, as each saves the whole choice.
  for (const each of group.querySelectorAll("input")) each.disabled = true;
  let message = "";
  try {
    await api("/api/control/scopes", { account: name, scopes });
    for (const errors of [pullErrors, spamErrors, taskErrors]) errors.delete(name);
    if (box.checked) message = `If ${name} has not allowed ${box.value} before, choose Sign in.`;
  } catch (error) {
    message = `Could not set the scope of ${name}: ${error.message}`;
  }
  await loadStatuses();
  controlStatus.textContent = message;
  mailboxRows.querySelector(`[aria-label="Scope of ${name}"] [value="${box.value}"]`)?.focus();
  loadTaskMailboxes();
  loadMailboxes();
}

function mailboxRow(mailbox) {
  const { name, address, provider, group, scopes = [], lastFetchedAt, lastError, emails, events, spam, tasks } = mailbox;
  const account = element("td");
  account.append(element("strong", address || name),
    element("span", [address ? name : "", provider].filter(Boolean).join(" · "), "about"));

  const fetched = element("td", lastFetchedAt ? when(lastFetchedAt) : "Never");
  fetched.dataset.label = "Last fetched";

  const running = pulling.get(name);
  const counts = [
    ...(scopes.includes("Email") ? [`${emails ?? 0} emails`] : []),
    ...(scopes.includes("Calendar") ? [`${events ?? 0} events`] : []),
  ].join(", ");
  const failure = counts ? pullErrors.get(name) ?? lastError : undefined;
  const state = running === "inbox" ? "Pulling…"
    : !counts ? "Email and calendar off"
    : failure ? failure
    : lastFetchedAt ? `OK · ${counts}` : "Not pulled yet";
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
  buttons.append(...mailboxPullMenu(mailbox), ...mailboxAgentMenu(name));
  const connect = button("Sign in", () => signIn({ account: name }));
  connect.title = "Sign in to this mailbox, or renew its sign-in";
  connect.setAttribute("aria-label", `Sign in to ${name}`);
  buttons.append(connect);
  action.append(buttons);

  const line = element("tr");
  line.append(account, groupCell(name, group), scopeCell(mailbox), fetched, result, action);
  return line;
}

function renderMailboxes() {
  mailboxRows.replaceChildren(...statuses.map(mailboxRow));
  pullButton.disabled = pulling.size > 0 || statuses.length === 0;
  showPulls(pullMenu, statuses);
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
    // Shows that the new sign-in works, and clears the old errors.
    await loadStatuses();
    await pull(account);
    await pull(account, "tasks");
  } catch (error) {
    signInStatus.textContent = `Could not sign in to ${label}: ${error.message}`;
  }
}

/** Pulls one mailbox: its Inbox and calendars, or with "spam" only its spam folder, or with "tasks" its tasks. */
async function pull(name, folder = "inbox") {
  const mailbox = statuses.find((each) => each.name === name);
  if (pulling.has(name) || (mailbox && !canPull(mailbox, folder))) return;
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
  for (const { name } of accounts) {
    for (const folder of folders) await pull(name, folder);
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
  // A folder or tag of the other type would list nothing.
  filters.elements.folder.value = "";
  filters.elements.tag.value = "";
  // The grid's rows are the other type's.
  itemsGrid.clear();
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
  placeSide();
  if (listing && filters.elements.type.value === page.slice(1)) loadFacets();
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
  for (const box of listPane.querySelectorAll("input.pick")) box.checked = false;
  bulkStatus.textContent = "";
  renderBulk();
  clearTimeout(typing);
  typing = setTimeout(load, delay);
}

function taskFiltersChanged(delay = 0) {
  // Never act on tasks chosen under a different filter.
  taskSelected.clear();
  taskAnchor = null;
  for (const box of tasksPane.querySelectorAll("input.pick")) box.checked = false;
  taskBulkStatus.textContent = "";
  renderTaskControls();
  clearTimeout(tasksTyping);
  tasksTyping = setTimeout(loadTasks, delay);
}

function spamFiltersChanged() {
  // Never act on emails chosen under a different filter.
  spamSelected.clear();
  spamAnchor = null;
  spamAgentStatus.textContent = "";
  spamBulkStatus.textContent = "";
  loadSpam();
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
  // Resetting leaves hidden fields as they are.
  filters.elements.folder.value = "";
  filters.elements.tag.value = "";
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
// Each list's select-all boxes, above it and in its grid's header.
for (const [container, data, chosen, render] of [
  [listPane, items, selected, () => renderBulk()],
  [tasksPane, tasks, taskSelected, () => renderTaskControls()],
  [spamPane, spamItems, spamSelected, () => renderSpamControls()],
]) {
  container.addEventListener("change", (event) => {
    if (!event.target.matches(".select-all")) return;
    for (const id of data.keys()) {
      if (event.target.checked) chosen.add(id);
      else chosen.delete(id);
    }
    for (const box of container.querySelectorAll("input.pick")) box.checked = event.target.checked;
    render();
  });
}
selectable(listPane, { choose, mark: (id) => { anchor = id; } });
selectable(tasksPane, { choose: chooseTask, mark: (id) => { taskAnchor = id; } });
selectable(spamPane, { choose: chooseSpam, mark: (id) => { spamAnchor = id; } });
for (const control of bulk.querySelectorAll("[data-action]")) {
  control.addEventListener("click", () => {
    // Closed here, because a button disabled by its own click no longer closes a popover.
    control.closest("[popover]").hidePopover();
    const { action, value } = control.dataset;
    bulkAct(selection("email"), { action, value: value === "true" });
  });
}
for (const option of bulk.querySelectorAll("#menu-agent button")) {
  option.addEventListener("click", async () => {
    option.closest("[popover]").hidePopover();
    const ids = selection("email").map((item) => item.id);
    if (await readyForBulk(itemsGrid, bulkStatus)) processWithAgent(option.dataset.value, ids);
  });
}
// A blank choice keeps what each email has.
bulkApply.addEventListener("click", async () => {
  const category = bulkCategory.value;
  const { names } = bulkFolders;
  const folder = bulkFolders.folders.find(({ name }) => name === bulkFolder.value);
  if (!category && !folder) {
    bulkStatus.textContent = "Choose a folder or a category.";
    return;
  }
  await bulkAct(selection("email"), (item) => {
    const folderId = folder?.ids[names.indexOf(item.mailbox.name)];
    return [
      ...(category ? categoryChanges(item, category === "None" ? "" : category) : []),
      ...(folderId && folderId !== item.folder?.id ? [{ action: "move", folderId }] : []),
    ];
  });
  bulkFolder.value = bulkCategory.value = "";
});
for (const [kind, bar] of [["items", bulk], ["tasks", taskBulk], ["spam", spamBulk]]) {
  const input = bar.querySelector(".bulk-tags input");
  // The box is emptied once every item has the change.
  const tag = async (action) => {
    if (await bulkTags(kind, targetsOf(kind), { [action]: parseTags(input.value) })) input.value = "";
  };
  for (const control of bar.querySelectorAll("[data-tags]")) {
    control.addEventListener("click", () => tag(control.dataset.tags));
  }
  // Enter adds.
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    tag("add");
  });
}

/** Sends each ticked task's changes to To Do, then lists the tasks again. */
async function bulkTasks(targets, change) {
  if (taskBusy || targets.length === 0) return;
  taskBusy = true;
  renderTaskControls();
  if (await readyForBulk(taskGrid, taskBulkStatus)) {
    await eachTarget(targets, taskBulkStatus, async (item) => {
      let waiting = false;
      for (const each of change(item)) {
        const result = await api("/api/actions", { type: "task", id: item.id, ...each });
        if (!result.item && !result.deleted) waiting = true;
      }
      untick(tasksPane, taskSelected, item.id);
      return waiting;
    });
    await loadTasks();
  }
  taskBusy = false;
  renderTaskControls();
}

taskBulkApply.addEventListener("click", async () => {
  const done = taskBulkDone.value;
  const importance = taskBulkImportance.value;
  if (!done && !importance) {
    taskBulkStatus.textContent = "Choose done or importance.";
    return;
  }
  await bulkTasks(taskTargets(), (item) => [
    ...(done && String(Boolean(item.isCompleted)) !== done ? [{ action: "complete", value: done === "true" }] : []),
    ...(importance && item.importance !== importance ? [{ action: "update", task: { importance } }] : []),
  ]);
  taskBulkDone.value = taskBulkImportance.value = "";
});
taskBulkDelete.addEventListener("click", async () => {
  const targets = taskTargets();
  const what = targets.length === 1 ? `"${targets[0].subject || "(no title)"}"` : `${targets.length} selected tasks`;
  const removed = targets.length === 1 ? "It is" : "They are";
  if (await ask(`Delete ${what}? ${removed} removed from Microsoft To Do.`)) {
    bulkTasks(targets, () => [{ action: "delete" }]);
  }
});
for (const toggle of document.querySelectorAll("[data-layout]")) {
  toggle.addEventListener("click", () => setLayout(toggle.dataset.layout));
}
// What is typed in a record is noted, so that it is not lost without asking.
document.addEventListener("input", (event) => {
  const form = event.target.closest?.("#detail form, #task-detail form, #spam-detail form");
  if (form) form.dataset.dirty = "";
});
addEventListener("beforeunload", (event) => {
  if (leaving) return;
  if (saves.pending() || [itemsGrid, taskGrid, spamGrid].some((grid) => grid.unsaved()) ||
    document.querySelector("article:not([hidden]) form[data-dirty]")) event.preventDefault();
});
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
more.addEventListener("click", () => load(next));
allAction.addEventListener("click", () => {
  location.hash = "#email";
  showType("email");
  filters.reset();
  filters.elements.folder.value = "";
  filters.elements.tag.value = "";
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
    // The grid has no panel beside it, so a record open beside the calendar closes or moves to the popup.
    if (layout === "grid" && !viewing() && !detail.hidden) {
      if (detail.querySelector("form[data-dirty]")) popUp(detail);
      else closeDetail();
    }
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
spamFilters.addEventListener("input", spamFiltersChanged);
spamFilters.addEventListener("submit", (event) => event.preventDefault());
spamCheck.addEventListener("click", () => checkSpam(spamTargets()));
for (const [action, { button: control }] of Object.entries(SPAM_CHANGES)) {
  control.addEventListener("click", () => changeSpam(action, spamTargets()));
}
spamMore.addEventListener("click", () => loadSpam(spamNext));
taskFilters.addEventListener("input", () => taskFiltersChanged(300));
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
addForm.elements.provider.addEventListener("change", showOfferedScopes);
addForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const scopes = [...addForm.querySelectorAll('[name="scopes"]:checked:enabled')].map((box) => box.value);
  signIn({ provider: addForm.elements.provider.value, name: addForm.elements.name.value, scopes });
});
showOfferedScopes();

function showOfferedScopes() {
  addForm.querySelector('[value="Task"]').disabled = addForm.elements.provider.value !== "outlook";
}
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
  const { width } = splitter.parentElement.getBoundingClientRect();
  sizeList((event.clientX - listPane.getBoundingClientRect().left) / width * 100);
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
