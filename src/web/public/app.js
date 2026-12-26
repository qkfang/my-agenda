// Mail content is untrusted, so it is only ever added as text, never as HTML.
const filters = document.querySelector("#filters");
const list = document.querySelector("#items");
const more = document.querySelector("#more");
const status = document.querySelector("#status");
const detail = document.querySelector("#detail");

let next = null;
let listRequest = 0;
let detailRequest = 0;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

async function api(path) {
  const response = await fetch(path, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(response.status === 401 ? "Signed out. Reload the page." : `HTTP ${response.status}`);
  return response.json();
}

// All-day events are dates, so they must not shift with the time zone.
function when(value, allDay) {
  return allDay
    ? new Date(value).toLocaleDateString(undefined, { dateStyle: "medium", timeZone: "UTC" })
    : new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function person(value) {
  if (!value) return "";
  return value.name && value.name !== value.address ? `${value.name} <${value.address}>` : value.address ?? "";
}

function row(item) {
  const button = element("button", undefined, item.isRead === false ? "item unread" : "item");
  button.type = "button";
  const meta = element("span", undefined, "meta");
  meta.append(
    element("span", item.type === "email" ? "Email" : "Event", `tag ${item.type}`),
    element("span", item.mailbox.name, "tag"),
    element("time", when(item.dateTime, item.isAllDay)),
  );
  const about = item.type === "email"
    ? person(item.sender)
    : [item.location, item.calendar?.name, item.isCancelled ? "Cancelled" : ""].filter(Boolean).join(" · ");
  button.append(meta, element("strong", item.subject || "(no subject)"), element("span", about, "about"));
  button.addEventListener("click", () => open(item, button));
  const entry = element("li");
  entry.append(button);
  return entry;
}

async function load(offset = 0) {
  const request = ++listRequest;
  const query = new URLSearchParams(new FormData(filters));
  query.set("offset", offset);
  status.textContent = "Loading…";
  more.hidden = true;
  if (offset === 0) list.replaceChildren();
  try {
    const page = await api(`/api/items?${query}`);
    if (request !== listRequest) return;
    list.append(...page.items.map(row));
    next = page.next;
    more.hidden = next === null;
    status.textContent = list.childElementCount ? `${list.childElementCount} shown` : "Nothing found.";
  } catch (error) {
    if (request !== listRequest) return;
    status.textContent = `Could not load: ${error.message}`;
  }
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
      ["Read", data.isRead ? "Yes" : "No"],
      ["Attachments", data.hasAttachments ? "Yes" : "No"],
    );
  } else {
    rows.push(
      ["Starts", when(data.start, data.isAllDay)],
      ["Ends", when(data.end, data.isAllDay)],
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
  const table = element("dl");
  for (const [name, value] of rows) {
    if (value) table.append(element("dt", name), element("dd", value));
  }
  return table;
}

async function open(item, button) {
  const request = ++detailRequest;
  list.querySelector("[aria-current]")?.removeAttribute("aria-current");
  button.setAttribute("aria-current", "true");
  detail.hidden = false;
  detail.replaceChildren(element("p", "Loading…"));
  try {
    const record = await api(`/api/items/${item.type}/${item.id}`);
    if (request !== detailRequest) return;
    const close = element("button", "Close", "close");
    close.type = "button";
    close.addEventListener("click", () => { detail.hidden = true; });
    const parts = [close, element("h2", record.data.subject || "(no subject)"), fields(record)];
    if (record.data.webLink?.startsWith("https://")) {
      const link = element("a", "Open in mailbox");
      link.href = record.data.webLink;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      parts.push(link);
    }
    if (record.type === "email") parts.push(element("pre", record.data.body || record.data.preview || "", "body"));
    const raw = element("details");
    raw.append(element("summary", "Full record (JSON)"), element("pre", JSON.stringify(record, null, 2)));
    parts.push(raw);
    detail.replaceChildren(...parts);
    detail.scrollTop = 0;
  } catch (error) {
    if (request !== detailRequest) return;
    detail.replaceChildren(element("p", `Could not load: ${error.message}`));
  }
}

let typing;
filters.addEventListener("input", () => {
  clearTimeout(typing);
  typing = setTimeout(load, 250);
});
filters.addEventListener("submit", (event) => event.preventDefault());
more.addEventListener("click", () => load(next));

load();
try {
  for (const mailbox of await api("/api/mailboxes")) {
    const option = element("option", `${mailbox.name} (${mailbox.address})`);
    option.value = mailbox.name;
    filters.elements.mailbox.append(option);
  }
} catch {
  // The list still works; only the mailbox filter is missing.
}
