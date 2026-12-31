// The grid, row selection and saves, the popup and the navigation panel that the lists share. Mail content
// is untrusted, so it is only ever added as text.
const DRAG = "application/x-agenda-items";
const DATES = ["date", "datetime-local"];
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function pencil(subject, onClick) {
  const node = element("button", "✎", "edit");
  node.type = "button";
  node.title = "Edit";
  node.setAttribute("aria-label", `Edit ${subject}`);
  node.addEventListener("click", onClick);
  return node;
}

/** Tags typed with commas between them, each once whatever its letter case. */
export function parseTags(text) {
  const found = new Map();
  for (const tag of text.split(",").map((each) => each.trim()).filter(Boolean)) {
    if (!found.has(tag.toLowerCase())) found.set(tag.toLowerCase(), tag);
  }
  return [...found.values()];
}

let toastTimer;
export function toast(message) {
  const node = document.querySelector("#toast");
  // A modal popup covers everything outside it.
  (document.querySelector("#popup[open]") ?? document.body).append(node);
  node.textContent = message;
  node.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove("show"), 4000);
}

/** Runs the saves of each row one at a time, in the order they were made. */
export function createSaves() {
  const rows = new Map();
  const counts = new Map();
  return {
    add(id, save) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
      const next = (rows.get(id) ?? Promise.resolve()).then(save).catch(() => {}).finally(() => {
        counts.set(id, counts.get(id) - 1);
        if (rows.get(id) === next) rows.delete(id);
      });
      rows.set(id, next);
      return next;
    },
    /** Whether the row has saves to run after the one now running. */
    more: (id) => (counts.get(id) ?? 0) > 1,
    pending: () => rows.size > 0,
    async settled() {
      while (rows.size) await Promise.all(rows.values());
    },
  };
}

/**
 * Shift-click selects every row from the last one clicked, and Ctrl-click one more or less, without
 * acting on what was clicked. Works on any element with "data-row", in a list or a grid.
 */
export function selectable(container, { choose, mark }) {
  const modified = (event) => event.shiftKey || event.ctrlKey || event.metaKey;
  // A record shown under its row is not part of the row.
  const rowOf = (target) => target.closest("article") ? null : target.closest("[data-row]");
  // Text that is being edited keeps its own Shift-click.
  const isEditing = (target) => target === document.activeElement &&
    target.matches("textarea, select, input:not([type=checkbox])");
  container.addEventListener("mousedown", (event) => {
    if (modified(event) && rowOf(event.target) && !isEditing(event.target)) event.preventDefault();
  });
  // Runs before the row's own handlers.
  container.addEventListener("click", (event) => {
    const row = rowOf(event.target);
    if (!row) return;
    const id = row.dataset.row;
    const box = row.querySelector("input.pick");
    if (event.target === box) {
      choose(id, box.checked, event.shiftKey);
    } else if (modified(event) && !isEditing(event.target)) {
      event.preventDefault();
      event.stopPropagation();
      choose(id, event.shiftKey || !box.checked, event.shiftKey);
    } else {
      mark(id);
    }
  }, true);
}

const valueOf = (control) => control.type === "checkbox" ? String(control.checked) : control.value;
// A half typed date has no value yet, which must not be taken for one that was cleared.
const unfinished = (control) => control.validity.badInput;
const changed = (node) => [...node.querySelectorAll("[data-field]")]
  .some((control) => valueOf(control) !== control.dataset.saved || unfinished(control));

/**
 * A table of items, sorted in the browser, whose cells with "data-field" are edited in place.
 * `columns` gives {key, label, value(item) to sort by, cell(item), className}, and `onCommit` is told
 * of each change to save. It reports back with mark().
 */
export function createGrid(root, { name, columns, selected, onCommit, onEdit, onRender }) {
  let shown = [];
  let waiting = false;
  // Each row's item, also while a redraw that may leave it out waits for the cell being edited.
  const rowItems = new WeakMap();
  // The values not saved, and why, by item ID.
  const failed = new Map();
  const editing = () => root.querySelector("tbody :is(input:not([type=checkbox]), select, textarea):focus");
  const rowFor = (id) => root.querySelector(`tbody tr[data-row="${CSS.escape(id)}"]`);
  const sortState = () => JSON.parse(localStorage.getItem(`sort-${name()}`) ?? "null");

  function sorted(items, cols) {
    const sort = sortState();
    const column = cols.find((each) => each.key === sort?.key && each.value);
    if (!column) return items;
    const direction = sort.ascending ? 1 : -1;
    // Blank values stay last both ways.
    return items.map((item) => ({ item, value: String(column.value(item) ?? "") }))
      .sort((a, b) => a.value && b.value ? collator.compare(a.value, b.value) * direction : !a.value - !b.value)
      .map(({ item }) => item);
  }

  function showFailure(row) {
    const entry = failed.get(row.dataset.row);
    row.classList.toggle("failed", Boolean(entry));
    row.title = entry?.message ?? "";
  }

  function buildRow(item, cols) {
    const row = element("tr");
    row.dataset.row = item.id;
    rowItems.set(row, item);
    const subject = item.subject || "(no subject)";
    const box = element("input", undefined, "pick");
    box.type = "checkbox";
    box.checked = selected.has(item.id);
    box.setAttribute("aria-label", `Select ${subject}`);
    const pick = element("td", undefined, "pick");
    pick.append(box);
    row.append(pick, ...cols.map((column) => {
      const cell = element("td", undefined, column.className);
      cell.append(...[column.cell(item)].flat().filter(Boolean));
      return cell;
    }));
    const edit = element("td", undefined, "edit-cell");
    edit.append(pencil(subject, () => onEdit(item.id)));
    row.append(edit);
    for (const control of row.querySelectorAll("[data-field]")) {
      control.dataset.saved = valueOf(control);
      const value = failed.get(item.id)?.fields.get(control.dataset.field);
      if (value !== undefined) {
        if (control.type === "checkbox") control.checked = value === "true";
        else control.value = value;
        control.dataset.saved = value;
      }
    }
    showFailure(row);
    return row;
  }

  function header(column) {
    const cell = element("th", undefined, column.className);
    if (!column.value) {
      cell.append(element("span", column.label, "hidden-label"));
      return cell;
    }
    const sort = element("button", column.heading ?? column.label, "sort");
    sort.type = "button";
    sort.title = `Sort by ${column.label.toLowerCase()}`;
    sort.setAttribute("aria-label", column.label);
    const state = sortState();
    if (state?.key === column.key) cell.setAttribute("aria-sort", state.ascending ? "ascending" : "descending");
    sort.addEventListener("click", () => {
      const ascending = !(sortState()?.key === column.key && sortState().ascending);
      localStorage.setItem(`sort-${name()}`, JSON.stringify({ key: column.key, ascending }));
      render();
      root.querySelector(`th[aria-sort] .sort`)?.focus();
    });
    cell.append(sort);
    return cell;
  }

  function render(items = shown) {
    shown = items;
    // Rows are not rebuilt under a cell being edited.
    if (editing()) {
      waiting = true;
      return;
    }
    waiting = false;
    for (const id of failed.keys()) if (!shown.some((item) => item.id === id)) failed.delete(id);
    if (!shown.length) {
      root.replaceChildren();
      onRender();
      return;
    }
    const cols = columns();
    const table = element("table");
    const head = element("tr");
    const all = element("input", undefined, "select-all");
    all.type = "checkbox";
    all.setAttribute("aria-label", "Select all shown items");
    const pick = element("th", undefined, "pick");
    pick.append(all);
    const edit = element("th", undefined, "edit-cell");
    edit.append(element("span", "Edit", "hidden-label"));
    head.append(pick, ...cols.map(header), edit);
    const thead = element("thead");
    thead.append(head);
    const body = element("tbody");
    body.append(...sorted(shown, cols).map((item) => buildRow(item, cols)));
    table.append(thead, body);
    const { scrollLeft, scrollTop } = root;
    root.replaceChildren(table);
    root.scrollLeft = scrollLeft;
    root.scrollTop = scrollTop;
    onRender();
  }

  function commit(control) {
    if (unfinished(control)) return;
    const value = valueOf(control);
    // A year half typed, as when the window loses the focus, is not saved.
    if (value === control.dataset.saved || (DATES.includes(control.type) && value && value < "1900")) return;
    control.dataset.saved = value;
    onCommit(rowItems.get(control.closest("tr")), control.dataset.field, control);
  }

  root.addEventListener("change", (event) => {
    // A date typed in changes with each digit, so it is saved on leaving it.
    if (event.target.matches("tbody [data-field]") && !DATES.includes(event.target.type)) commit(event.target);
  });
  root.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && event.target.matches("tbody [data-field]") && DATES.includes(event.target.type)) {
      commit(event.target);
    }
  });
  root.addEventListener("focusout", (event) => {
    if (event.target.matches("tbody [data-field]") && DATES.includes(event.target.type)) commit(event.target);
    setTimeout(() => { if (waiting) render(); });
  });

  return {
    render,
    /** Shows an item's new values, leaving the cell being edited. */
    update(item) {
      shown = shown.map((each) => each.id === item.id ? item : each);
      const row = rowFor(item.id);
      if (!row) return;
      rowItems.set(row, item);
      const fresh = [...buildRow(item, columns()).cells];
      [...row.cells].forEach((cell, index) => {
        if (cell.classList.contains("pick") || changed(cell)) return;
        if (!cell.contains(document.activeElement)) {
          cell.replaceWith(fresh[index]);
          return;
        }
        // The focused box takes the value as stored, without losing the focus.
        const control = cell.querySelector("input:not([type=checkbox])[data-field], textarea[data-field]");
        const next = fresh[index].querySelector("[data-field]");
        if (control && next && control.value !== next.value) {
          control.value = next.value;
          control.dataset.saved = control.value;
        }
      });
    },
    remove(id) {
      shown = shown.filter((item) => item.id !== id);
      failed.delete(id);
      rowFor(id)?.remove();
    },
    clear() {
      shown = [];
      waiting = false;
      failed.clear();
      root.replaceChildren();
    },
    /** Notes whether these fields of a row were saved; with an `error` the row turns red. */
    mark(id, fields, error) {
      const row = rowFor(id);
      // A row no longer shown cannot be fixed, so it must not stop bulk actions.
      if (error && !row) return;
      const entry = failed.get(id) ?? { fields: new Map(), message: "" };
      for (const field of fields) {
        const control = row?.querySelector(`[data-field="${field}"]`);
        if (!error) entry.fields.delete(field);
        else if (control) entry.fields.set(field, control.dataset.saved);
      }
      if (error) entry.message = error;
      if (error || entry.fields.size) failed.set(id, entry);
      else failed.delete(id);
      if (row) showFailure(row);
    },
    hasFailed: () => failed.size > 0,
    unsaved: () => failed.size > 0 || changed(root),
  };
}

/** Shows a record's panel in a popup over the view. Cancel, close and Esc ask before discarding changes. */
export function createPopup(dialog, ask) {
  let panel = null;
  let restore;
  const observer = new MutationObserver(() => { if (panel?.hidden) release(); });
  const dirty = () => Boolean(panel?.querySelector("form[data-dirty]")) ||
    [...panel?.querySelectorAll("form input") ?? []].some(unfinished);
  const discard = () => ask("Discard unsaved changes?", "Discard");

  function release() {
    if (!panel) return;
    const was = panel;
    panel = null;
    observer.disconnect();
    for (const form of was.querySelectorAll("form[data-dirty]")) delete form.dataset.dirty;
    if (dialog.open) dialog.close();
    restore(was);
  }
  async function close() {
    if (dirty() && !await discard()) return;
    release();
  }
  let discarding = false;
  dialog.addEventListener("click", async (event) => {
    const control = event.target.closest("button.close, button[data-cancel]");
    if (!control || discarding || !dirty()) return;
    event.preventDefault();
    event.stopPropagation();
    if (!await discard()) return;
    for (const form of panel.querySelectorAll("form[data-dirty]")) delete form.dataset.dirty;
    // A half typed date stays half typed, and is not to be asked about again.
    discarding = true;
    control.click();
    discarding = false;
  }, true);
  // On the document, as the focus falls to the body when what had it in the popup is redrawn.
  document.addEventListener("keydown", (event) => {
    if (!panel || !(dialog.contains(event.target) || event.target === document.body)) return;
    // An open menu takes the Escape itself.
    if (event.key !== "Escape" || event.isComposing || dialog.querySelector(":popover-open")) return;
    event.preventDefault();
    close();
  });
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener("close", () => { if (!dialog.open) release(); });

  return {
    holds: (node) => panel === node,
    /** `back` puts the panel where it came from. */
    open(node, back) {
      if (panel === node) return;
      release();
      panel = node;
      restore = back;
      dialog.prepend(node);
      node.hidden = false;
      observer.observe(node, { attributeFilter: ["hidden"] });
      dialog.showModal();
    },
  };
}

/** A panel resized by dragging its edge or with the arrow keys, and reset by double-clicking it. */
function resizable(splitter, panel, key) {
  const show = (width) => {
    if (width) document.documentElement.style.setProperty(`--${key}`, `${width}px`);
    else document.documentElement.style.removeProperty(`--${key}`);
    splitter.setAttribute("aria-valuenow", panel.offsetWidth);
  };
  // Stores the width the panel got, which the style sheet keeps within limits.
  const resize = (width) => {
    show(width);
    localStorage.setItem(key, panel.offsetWidth);
  };
  let start;
  splitter.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    splitter.setPointerCapture(event.pointerId);
    start = { x: event.clientX, width: panel.offsetWidth };
  });
  splitter.addEventListener("pointermove", (event) => {
    if (splitter.hasPointerCapture(event.pointerId)) resize(start.width + event.clientX - start.x);
  });
  splitter.addEventListener("keydown", (event) => {
    const step = { ArrowLeft: -16, ArrowRight: 16 }[event.key];
    if (!step) return;
    event.preventDefault();
    resize(panel.offsetWidth + step);
  });
  splitter.addEventListener("dblclick", () => {
    localStorage.removeItem(key);
    show();
  });
  show(Number(localStorage.getItem(key)));
}

/**
 * The navigation panel. Its sections collapse and stay collapsed, and its entries can be dropped on.
 * `dragged` gives the IDs that dragging an item takes along.
 */
export function createSide(side, splitter, dragged) {
  const sections = side.querySelector(".sections");
  const drops = new WeakMap();
  resizable(splitter, side, "side-width");

  const target = (event) => {
    if (!event.dataTransfer.types.includes(DRAG)) return null;
    const node = event.target instanceof Element ? event.target : event.target.parentElement;
    const button = node.closest("button");
    return button && drops.has(button) ? button : null;
  };
  const highlight = (node) => {
    for (const other of side.querySelectorAll(".drop-target")) other.classList.remove("drop-target");
    node?.classList.add("drop-target");
  };
  document.addEventListener("dragstart", (event) => {
    const id = event.target.closest?.("[data-drag]")?.dataset.drag;
    if (!id) return;
    // Without a link's address, so that dropping on a text box does not type it there.
    event.dataTransfer.clearData();
    event.dataTransfer.setData(DRAG, JSON.stringify(dragged(id)));
    event.dataTransfer.effectAllowed = "copyMove";
  });
  side.addEventListener("dragover", (event) => {
    const node = target(event);
    highlight(node);
    if (node) event.preventDefault();
  });
  side.addEventListener("dragleave", (event) => { if (!side.contains(event.relatedTarget)) highlight(); });
  side.addEventListener("drop", (event) => {
    const node = target(event);
    highlight();
    if (!node) return;
    event.preventDefault();
    drops.get(node)(JSON.parse(event.dataTransfer.getData(DRAG)));
  });
  document.addEventListener("dragend", () => highlight());

  return {
    /** Each section is {key, title, entries: [{label, title, depth, count, current, choose, drop}]}. */
    render(list) {
      const focused = sections.contains(document.activeElement) ? document.activeElement.dataset.key : undefined;
      sections.replaceChildren(...list.map(({ key, title, entries }) => {
        const section = element("details");
        section.open = !localStorage.getItem(`${key}-closed`);
        section.addEventListener("toggle", () => {
          if (section.open) localStorage.removeItem(`${key}-closed`);
          else localStorage.setItem(`${key}-closed`, "true");
        });
        const ul = element("ul");
        ul.append(...entries.map((entry) => {
          const button = element("button", undefined, entry.depth ? `depth-${Math.min(entry.depth, 3)}` : "");
          button.type = "button";
          button.title = entry.title ?? entry.label;
          button.dataset.key = `${key}:${entry.title ?? entry.label}`;
          button.append(element("span", entry.label),
            ...(entry.count === undefined ? [] : [element("span", entry.count, "count")]));
          if (entry.current) button.setAttribute("aria-current", "true");
          button.addEventListener("click", () => {
            if (side.matches(":popover-open")) side.hidePopover();
            entry.choose();
          });
          if (entry.drop) drops.set(button, entry.drop);
          const line = element("li");
          line.append(button);
          return line;
        }));
        section.append(element("summary", title), ul);
        return section;
      }));
      if (focused) sections.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus();
    },
  };
}
