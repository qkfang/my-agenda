"""Tools that read the saved emails, events and tasks (see spec/README.md)."""

import re
from typing import Annotated

from agent_framework import tool

from data_api import DataError, fetch

_MAX_RESULTS = 50
_MAX_BODY_CHARS = 20_000
_NOT_FOUND = {"error": "No email has this id."}


async def _search(path: str, **request) -> list[dict]:
    try:
        return (await fetch(path, **request))["items"]
    except DataError as error:
        return [{"error": str(error)}]


def _given(values: dict) -> dict:
    return {key: value for key, value in values.items() if value}


@tool
async def list_mailboxes() -> list[dict]:
    """List the mailboxes with their address, scopes (what each is used for), last successful fetch and last error."""
    fields = ("name", "provider", "scopes", "address", "lastFetchedAt", "lastError")
    return [{field: box[field] for field in fields if field in box} for box in await fetch("status")]


@tool
async def search_emails(
    search: Annotated[str, "One word or exact phrase to find in the subject, body or sender; empty for all"] = "",
    mailbox: Annotated[str, "Mailbox name from list_mailboxes; empty for all"] = "",
    since: Annotated[str, "Only received at or after this UTC date or time, e.g. 2026-01-31"] = "",
    limit: Annotated[int, f"Maximum results, up to {_MAX_RESULTS}"] = 20,
) -> list[dict]:
    """Search the saved emails, newest first. Returns summaries without bodies."""
    query = _given({"search": search, "mailbox": mailbox, "since": since})
    return await _search("emails/search", body={**query, "limit": min(max(limit, 1), _MAX_RESULTS)})


@tool
async def read_email(email_id: Annotated[str, "id returned by search_emails"]) -> dict:
    """Read one saved email, including its recipients and plain text body."""
    # The ID becomes part of the URL.
    if not re.fullmatch(r"[0-9a-f]{64}", email_id):
        return _NOT_FOUND
    try:
        item = await fetch(f"items/email/{email_id}")
    except DataError as error:
        return _NOT_FOUND if error.status == 404 else {"error": str(error)}
    # The API also finds deleted emails, in the archive.
    if "deletedAt" in item:
        return _NOT_FOUND
    data = item["data"]
    return {**data, "mailbox": item["mailbox"], "body": (data.get("body") or "")[:_MAX_BODY_CHARS]}


@tool
async def search_events(
    since: Annotated[str, "Events ending after this UTC time, e.g. 2026-01-31T00:00:00Z; empty for now"] = "",
    before: Annotated[str, "Events starting before this UTC time; empty for no end"] = "",
    search: Annotated[str, "Word or phrase in the subject or location; empty for all"] = "",
    limit: Annotated[int, f"Maximum results, up to {_MAX_RESULTS}"] = 20,
) -> list[dict]:
    """List saved calendar events of all mailboxes, earliest first. Times are UTC.

    One with the category Orphan is no longer in its calendar."""
    query = _given({"since": since, "before": before, "search": search})
    return await _search("events", params={**query, "limit": str(min(max(limit, 1), _MAX_RESULTS))})


@tool
async def list_tasks(
    mailbox: Annotated[str, "Mailbox name from list_mailboxes; empty for all"] = "",
    status: Annotated[str, "open, completed or all"] = "open",
    search: Annotated[str, "Word or phrase in the title or notes; empty for all"] = "",
    offset: Annotated[int, "To read on, the number of tasks already returned"] = 0,
) -> list[dict]:
    """List saved Microsoft To Do tasks of Outlook and Hotmail mailboxes, a page at a time.

    "due" is a date, and "preview" the start of the notes."""
    query = _given({"mailbox": mailbox, "q": search, "offset": str(max(offset, 0))})
    return await _search("tasks", params={**query, "status": status})
