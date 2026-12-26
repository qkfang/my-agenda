"""The agent's structured input, and the Cosmos DB search conditions it stands for.

The structure is described in spec/agent-input.schema.json.
"""

import json
import re
from dataclasses import dataclass

MAX_EMAILS = 50
LABELS = ("Action", "Info", "Clean")

_SEARCH_FIELDS = ("c.data.subject", "c.data.preview", "c.data.body", 'c.data["from"].name', 'c.data["from"].address')
_TEXT = {"mailbox": "mailbox", "search": "search", "since": "since", "before": "before", "category": "category"}
_FLAGS = {"unreadOnly": "unread_only", "flaggedOnly": "flagged_only", "unlabelledOnly": "unlabelled_only"}
_TIME = re.compile(r"\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}Z)?")


@dataclass(frozen=True)
class EmailFilter:
    """Every condition given must match. An empty filter matches all saved emails."""

    ids: tuple[str, ...] = ()
    mailbox: str = ""
    search: str = ""
    since: str = ""
    before: str = ""
    category: str = ""
    unread_only: bool = False
    flagged_only: bool = False
    unlabelled_only: bool = False


@dataclass(frozen=True)
class TriageRequest:
    filter: EmailFilter
    limit: int


def conditions(filter: EmailFilter) -> tuple[list[str], list[dict]]:
    """The WHERE clauses for emails in the events container, and their query parameters."""
    where, parameters = ["c.type = 'email'"], []

    def add(clause: str, name: str, value) -> None:
        where.append(clause)
        parameters.append({"name": name, "value": value})

    if filter.ids:
        add("ARRAY_CONTAINS(@ids, c.id)", "@ids", list(filter.ids))
    if filter.mailbox:
        add("c.mailbox.name = @mailbox", "@mailbox", filter.mailbox)
    if filter.search:
        add(f"({' OR '.join(f'CONTAINS({field}, @search, true)' for field in _SEARCH_FIELDS)})",
            "@search", filter.search)
    if filter.since:
        add("c.dateTime >= @since", "@since", filter.since)
    if filter.before:
        add("c.dateTime < @before", "@before", filter.before)
    if filter.category:
        add("EXISTS(SELECT VALUE name FROM name IN c.data.categories WHERE StringEquals(name, @category, true))",
            "@category", filter.category)
    if filter.unread_only:
        where.append("c.data.isRead = false")
    if filter.flagged_only:
        where.append("c.data.isFlagged = true")
    if filter.unlabelled_only:
        labelled = " OR ".join(f"StringEquals(label, '{label}', true)" for label in LABELS)
        where.append(f"NOT EXISTS(SELECT VALUE label FROM label IN c.data.categories WHERE {labelled})")
    return where, parameters


def parse_filter(value: object) -> EmailFilter:
    """Strict, because a misspelled or ignored condition would widen the search."""
    if not isinstance(value, dict):
        raise ValueError('"filter" must be an object.')
    fields = {}
    for key, item in value.items():
        if key == "ids":
            if not (isinstance(item, list) and 0 < len(item) <= MAX_EMAILS
                    and all(isinstance(each, str) and re.fullmatch(r"[0-9a-f]{64}", each) for each in item)):
                raise ValueError(f'"filter.ids" needs 1-{MAX_EMAILS} email IDs.')
            fields["ids"] = tuple(item)
        elif key in _TEXT:
            if not (isinstance(item, str) and 0 < len(item) <= 100):
                raise ValueError(f'"filter.{key}" needs 1-100 characters.')
            if key in ("since", "before") and not _TIME.fullmatch(item):
                raise ValueError(f'"filter.{key}" must be a UTC date or time, such as 2026-01-31.')
            fields[_TEXT[key]] = item
        elif key in _FLAGS:
            if not isinstance(item, bool):
                raise ValueError(f'"filter.{key}" must be true or false.')
            fields[_FLAGS[key]] = item
        else:
            raise ValueError(f'"filter.{key}" is not a filter condition.')
    # Chosen emails are reviewed again; a search only picks up new ones, unless asked otherwise.
    fields.setdefault("unlabelled_only", "ids" not in fields)
    return EmailFilter(**fields)


def parse_request(text: str) -> TriageRequest | None:
    """Returns None for an ordinary chat message, which is left to the model."""
    try:
        payload = json.loads(text)
    except ValueError:
        return None
    if not isinstance(payload, dict) or "task" not in payload:
        return None
    if payload["task"] != "triage":
        raise ValueError('"task" must be "triage".')
    unknown = set(payload) - {"task", "filter", "limit"}
    if unknown:
        raise ValueError(f'Unknown field "{sorted(unknown)[0]}".')
    filter = parse_filter(payload.get("filter", {}))
    limit = payload.get("limit", len(filter.ids) or 20)
    if type(limit) is not int or not 1 <= limit <= MAX_EMAILS:
        raise ValueError(f'"limit" must be a number from 1 to {MAX_EMAILS}.')
    return TriageRequest(filter, limit)
