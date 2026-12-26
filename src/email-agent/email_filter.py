"""The agent's structured input, and the email search it stands for.

The structure is described in spec/agent-input.schema.json.
"""

import json
import re
from dataclasses import dataclass

LABELS = ("Action", "Info", "Clean")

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
    limit: int | None  # None reviews every matching email.


def to_search(filter: EmailFilter) -> dict:
    """The conditions as the Function App's email search takes them."""
    fields = {key: getattr(filter, name) for key, name in (_TEXT | _FLAGS).items()}
    fields["ids"] = list(filter.ids)
    return {key: value for key, value in fields.items() if value}


def parse_filter(value: object) -> EmailFilter:
    """Strict, because a misspelled or ignored condition would widen the search."""
    if not isinstance(value, dict):
        raise ValueError('"filter" must be an object.')
    fields = {}
    for key, item in value.items():
        if key == "ids":
            if not (isinstance(item, list) and item
                    and all(isinstance(each, str) and re.fullmatch(r"[0-9a-f]{64}", each) for each in item)):
                raise ValueError('"filter.ids" needs one or more email IDs.')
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
    limit = payload.get("limit")
    if "limit" in payload and (type(limit) is not int or limit < 1):
        raise ValueError('"limit" must be a whole number, 1 or more.')
    return TriageRequest(filter, limit)
