// The Calendar tab's View: a day, work week, week or month of events, laid out as Outlook does.
const VIEWS = { day: "Day", workweek: "Work week", week: "Week", month: "Month" };
// The height of an hour, which style.css also has.
const HOUR = 48;
// A shorter event is drawn this long, so its subject can be read.
const SHORTEST = 30;
const MONTH_ENTRIES = 3;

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

const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const plusDays = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
const monday = (date) => plusDays(date, -((date.getDay() + 6) % 7));
const sameDay = (a, b) => a.toDateString() === b.toDateString();
const format = (date, options) => date.toLocaleDateString(undefined, options);
const clock = (date) => date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const day = (date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()]
  .map((part) => String(part).padStart(2, "0")).join("-");

/** The days a view shows around a date. A month has the whole weeks it touches. */
export function viewDays(view, date) {
  const run = (first, count) => Array.from({ length: count }, (_, index) => plusDays(first, index));
  if (view === "day") return run(startOfDay(date), 1);
  if (view !== "month") return run(monday(date), view === "workweek" ? 5 : 7);
  const first = monday(new Date(date.getFullYear(), date.getMonth(), 1));
  const last = new Date(date.getFullYear(), date.getMonth() + 1, 0);
  // Rounded, as a day with a clock change is not exactly 24 hours long.
  return run(first, Math.ceil((Math.round((last - first) / 86_400_000) + 1) / 7) * 7);
}

/** When an event starts and ends here. An all-day event's times are dates, so they are read as local ones. */
function span({ dateTime, endTime, isAllDay }) {
  const read = (value) => new Date(isAllDay ? `${value.slice(0, 10)}T00:00` : value);
  const start = read(dateTime);
  return { start, end: endTime ? read(endTime) : start };
}

export function onDay(item, date) {
  const { start, end } = span(item);
  return start < plusDays(date, 1) && (end > date || start >= date);
}

/**
 * Places events that overlap side by side. Each has "from" and "to" in minutes of the day, and gets its
 * "column" and the number of columns "of" those it overlaps with.
 */
export function columns(entries) {
  const sorted = [...entries].sort((a, b) => a.from - b.from || b.to - a.to);
  let group = [];
  let ends = [];
  const close = () => {
    for (const entry of group) entry.of = ends.length;
    group = [];
    ends = [];
  };
  for (const entry of sorted) {
    if (ends.every((end) => end <= entry.from)) close();
    const free = ends.findIndex((end) => end <= entry.from);
    entry.column = free < 0 ? ends.length : free;
    ends[entry.column] = entry.to;
    group.push(entry);
  }
  close();
  return sorted;
}

// A color with alpha, made solid for a checkbox.
const solid = (color) => (/^#[0-9a-f]{8}$/i.test(color) ? color.slice(0, 7) : color);

/**
 * Builds the view in `root`. `fetchEvents` reads the events between two days, the second left out,
 * and `newEvent` is given the start and end of a slot that was clicked, if any.
 */
export function createCalendarView({ root, fetchEvents, mailboxes, colorOf, openEvent, newEvent }) {
  const kept = localStorage.getItem("calendarView");
  let view = Object.hasOwn(VIEWS, kept ?? "") ? kept : "week";
  // The day the view is built around, and the month the small calendar shows.
  let date = startOfDay(new Date());
  let month = date;
  let events = [];
  let request = 0;
  let current = null;
  // Where the hours are scrolled to, which starts at the morning.
  let scrolled = 7.5 * HOUR;
  const unticked = new Set();

  const create = button("New event", () => newEvent(), "primary");
  const switches = Object.entries(VIEWS).map(([name, label]) => {
    const control = button(label, () => {
      view = name;
      localStorage.setItem("calendarView", name);
      load();
    });
    control.dataset.view = name;
    return control;
  });
  const toolbar = element("div", undefined, "cal-toolbar");
  toolbar.append(create, ...switches);

  const mini = element("div");
  const calendars = element("fieldset", undefined, "cal-calendars");
  const side = element("div", undefined, "cal-side");
  side.append(mini, calendars);

  const goTo = (value) => {
    date = startOfDay(value);
    month = date;
    load();
  };
  const step = (by) => goTo(view === "month"
    ? new Date(date.getFullYear(), date.getMonth() + by, 1)
    : plusDays(date, by * (view === "day" ? 1 : 7)));
  const previous = button("‹", () => step(-1), "cal-arrow");
  previous.setAttribute("aria-label", "Previous");
  const following = button("›", () => step(1), "cal-arrow");
  following.setAttribute("aria-label", "Next");
  const title = element("h2");
  const status = element("span", undefined, "about");
  status.setAttribute("role", "status");
  const bar = element("div", undefined, "cal-nav");
  bar.append(button("Today", () => goTo(new Date())), previous, following, title, status);
  const grid = element("div", undefined, "cal-grid");
  const main = element("div", undefined, "cal-main");
  main.append(bar, grid);
  const body = element("div", undefined, "cal-body");
  body.append(side, main);
  root.replaceChildren(toolbar, body);

  function showDay(value) {
    view = "day";
    goTo(value);
  }

  function entry(item, text, className) {
    const node = button(undefined, () => openEvent(item), `cal-event ${className}`);
    const gone = item.isCancelled || item.categories?.includes("Orphan");
    if (gone) node.classList.add("gone");
    node.dataset.id = item.id;
    if (item.id === current) node.setAttribute("aria-current", "true");
    node.style.setProperty("--event", colorOf(item.mailbox.name) ?? "#2563eb33");
    node.append(...text);
    node.title = [item.subject || "(no subject)", item.isAllDay ? "All day" : clock(span(item).start),
      item.location, item.mailbox.name, gone && (item.isCancelled ? "Cancelled" : "Orphan")]
      .filter(Boolean).join(" · ");
    return node;
  }

  const chip = (item) => entry(item,
    [`${item.isAllDay ? "" : `${clock(span(item).start)} `}${item.subject || "(no subject)"}`], "chip");

  /** Clicking the empty part of a cell, not an event in it. */
  function onEmpty(node, act) {
    node.addEventListener("click", (event) => {
      if (event.target === node && mailboxes().length) act(event);
    });
  }

  function slot(start, end, isAllDay) {
    const time = (value) => `${value.toISOString().slice(0, 19)}Z`;
    newEvent(isAllDay
      ? { start: `${day(start)}T00:00:00Z`, end: `${day(end)}T00:00:00Z`, isAllDay }
      : { start: time(start), end: time(end), isAllDay });
  }

  function hours(days, shown) {
    const today = new Date();
    const row = (className, first, cells) => {
      const line = element("div", undefined, `cal-row ${className}`);
      line.append(first, ...cells);
      return line;
    };
    const heads = days.map((each) => {
      const head = button(undefined, () => showDay(each), sameDay(each, today) ? "cal-head today" : "cal-head");
      head.append(element("strong", each.getDate()), format(each, { weekday: "short" }));
      head.setAttribute("aria-label", format(each, { weekday: "long", day: "numeric", month: "long" }));
      return head;
    });
    const allDay = days.map((each) => {
      const cell = element("div");
      cell.append(...shown.filter((item) => item.isAllDay && onDay(item, each)).map(chip));
      onEmpty(cell, () => slot(each, plusDays(each, 1), true));
      return cell;
    });
    const gutter = element("div", undefined, "cal-gutter");
    gutter.append(...Array.from({ length: 24 }, (_, hour) => element("div",
      new Date(2000, 0, 1, hour).toLocaleTimeString(undefined, { hour: "numeric" }))));
    const columnsShown = days.map((each) => {
      const column = element("div", undefined, "cal-column");
      column.append(...Array.from({ length: 24 }, () => element("div", undefined, "cal-hour")));
      // By the clock, so a day when the clocks change still lines up with the hours.
      const minutes = (value, outside) => (sameDay(value, each)
        ? value.getHours() * 60 + value.getMinutes() : outside);
      const timed = shown.filter((item) => !item.isAllDay && onDay(item, each)).map((item) => {
        const { start, end } = span(item);
        const from = Math.min(minutes(start, 0), 1440 - SHORTEST);
        return { item, start, from, to: Math.max(minutes(end, 1440), from + SHORTEST) };
      });
      for (const { item, start, from, to, column: place, of } of columns(timed)) {
        const node = entry(item, [element("strong", item.subject || "(no subject)"),
          element("span", [clock(start), item.location].filter(Boolean).join(" · "))], "timed");
        // Too low for two lines.
        if (to - from < 45) node.classList.add("short");
        Object.assign(node.style, {
          top: `${from * HOUR / 60}px`, height: `${(to - from) * HOUR / 60}px`,
          left: `${place * 100 / of}%`, width: `${100 / of}%`,
        });
        column.append(node);
      }
      onEmpty(column, (event) => {
        const half = Math.floor((event.clientY - column.getBoundingClientRect().top) / (HOUR / 2));
        const at = (extra) => new Date(each.getFullYear(), each.getMonth(), each.getDate(), 0, half * 30 + extra);
        slot(at(0), at(60), false);
      });
      return column;
    });
    const top = element("div", undefined, "cal-sticky");
    top.append(row("cal-heads", element("div"), heads),
      row("cal-allday", element("div", undefined, "cal-gutter"), allDay));
    const scroll = element("div", undefined, "cal-scroll");
    scroll.style.setProperty("--days", days.length);
    scroll.append(top, row("cal-hours", gutter, columnsShown));
    scroll.addEventListener("scroll", () => { scrolled = scroll.scrollTop; });
    return scroll;
  }

  function weeks(days, shown) {
    const table = element("div", undefined, "cal-month");
    table.style.setProperty("--weeks", days.length / 7);
    table.append(...days.slice(0, 7).map((each) => element("div", format(each, { weekday: "short" }), "cal-weekday")));
    const today = new Date();
    table.append(...days.map((each) => {
      const cell = element("div", undefined, "cal-cell");
      if (each.getMonth() !== date.getMonth()) cell.classList.add("other");
      if (sameDay(each, today)) cell.classList.add("today");
      const number = button(each.getDate(), () => showDay(each), "cal-number");
      number.setAttribute("aria-label", format(each, { weekday: "long", day: "numeric", month: "long" }));
      const found = shown.filter((item) => onDay(item, each))
        .sort((a, b) => Number(b.isAllDay === true) - Number(a.isAllDay === true) || span(a).start - span(b).start);
      cell.append(number, ...found.slice(0, MONTH_ENTRIES).map(chip));
      if (found.length > MONTH_ENTRIES) {
        cell.append(button(`+${found.length - MONTH_ENTRIES} more`, () => showDay(each), "cal-more"));
      }
      onEmpty(cell, () => {
        const at = (hour) => new Date(each.getFullYear(), each.getMonth(), each.getDate(), hour);
        slot(at(9), at(10), false);
      });
      return cell;
    }));
    return table;
  }

  function renderMini(days) {
    const head = element("div", undefined, "cal-mini-head");
    const turn = (label, text, by) => {
      const control = button(text, () => {
        month = new Date(month.getFullYear(), month.getMonth() + by, 1);
        renderMini(viewDays(view, date));
      });
      control.setAttribute("aria-label", label);
      return control;
    };
    head.append(element("strong", format(month, { month: "long", year: "numeric" })),
      turn("Previous month", "↑", -1), turn("Next month", "↓", 1));
    const table = element("div", undefined, "cal-mini-grid");
    const all = viewDays("month", month);
    table.append(...all.slice(0, 7).map((each) => element("span", format(each, { weekday: "narrow" }))));
    const today = new Date();
    table.append(...all.map((each) => {
      const control = button(each.getDate(), () => goTo(each));
      control.setAttribute("aria-label", format(each, { day: "numeric", month: "long", year: "numeric" }));
      control.classList.toggle("other", each.getMonth() !== month.getMonth());
      control.classList.toggle("today", sameDay(each, today));
      control.classList.toggle("chosen", view !== "month" && days.some((shown) => sameDay(shown, each)));
      return control;
    }));
    mini.replaceChildren(head, table);
  }

  function renderCalendars() {
    calendars.replaceChildren(element("legend", "My calendars"), ...mailboxes().map(({ name, address }) => {
      const box = element("input");
      box.type = "checkbox";
      box.checked = !unticked.has(name);
      box.style.accentColor = solid(colorOf(name) ?? "");
      box.addEventListener("change", () => {
        if (box.checked) unticked.delete(name);
        else unticked.add(name);
        render();
      });
      const label = element("label", ` ${name}`);
      label.title = address;
      label.prepend(box);
      return label;
    }));
  }

  function render() {
    const days = viewDays(view, date);
    for (const control of switches) control.setAttribute("aria-pressed", control.dataset.view === view);
    create.disabled = mailboxes().length === 0;
    const long = { day: "numeric", month: "long", year: "numeric" };
    title.textContent = view === "month" ? format(date, { month: "long", year: "numeric" })
      : view === "day" ? format(date, { weekday: "long", ...long })
      : new Intl.DateTimeFormat(undefined, long).formatRange(days[0], days.at(-1));
    renderMini(days);
    renderCalendars();
    const shown = events.filter((item) => !unticked.has(item.mailbox.name));
    const table = view === "month" ? weeks(days, shown) : hours(days, shown);
    grid.replaceChildren(table);
    table.scrollTop = scrolled;
  }

  async function load() {
    const mine = ++request;
    const days = viewDays(view, date);
    status.textContent = "Loading…";
    render();
    try {
      const found = await fetchEvents(days[0], plusDays(days.at(-1), 1));
      if (mine !== request) return;
      events = found;
      status.textContent = "";
    } catch (error) {
      if (mine !== request) return;
      events = [];
      status.textContent = `Could not load: ${error.message}`;
    }
    render();
  }

  /** Marks the event whose record is open. */
  function highlight(id) {
    current = id;
    for (const node of grid.querySelectorAll("[data-id]")) {
      if (node.dataset.id === id) node.setAttribute("aria-current", "true");
      else node.removeAttribute("aria-current");
    }
  }

  return { load, render, highlight, goTo };
}
