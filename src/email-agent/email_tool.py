"""Tools that read the saved emails (see spec/agenda-item.schema.json)."""

import re
from typing import Annotated

from agent_framework import tool

from data_api import DataError, fetch
from email_filter import EmailFilter, to_search

_MAX_RESULTS = 50
_MAX_BODY_CHARS = 20_000
_NOT_FOUND = {"error": "No email has this id."}


async def saved_email(email_id: str) -> dict:
    """The whole saved item of an email."""
    return await fetch(f"items/email/{email_id}")


@tool
async def list_mailboxes() -> list[dict]:
    """List the mailboxes with their address, last successful fetch, last error and email count."""
    fields = ("name", "provider", "address", "lastFetchedAt", "lastError", "emails")
    return [{field: box[field] for field in fields if field in box} for box in await fetch("status")]


@tool
async def search_emails(
    search: Annotated[str, "One word or exact phrase to find in the subject, body or sender; empty for all"] = "",
    mailbox: Annotated[str, "Mailbox name from list_mailboxes; empty for all"] = "",
    since: Annotated[str, "Only received at or after this UTC date or time, e.g. 2026-01-31"] = "",
    before: Annotated[str, "Only received before this UTC date or time"] = "",
    category: Annotated[str, "Only emails with this label, such as Action, Info or Clean"] = "",
    unread_only: bool = False,
    flagged_only: bool = False,
    offset: Annotated[int, "Number of results to skip, to page through more"] = 0,
    limit: Annotated[int, f"Maximum results, up to {_MAX_RESULTS}"] = 20,
) -> list[dict]:
    """Search the saved emails, newest first. Returns summaries without bodies."""
    query = to_search(EmailFilter(
        mailbox=mailbox, search=search, since=since, before=before, category=category,
        unread_only=unread_only, flagged_only=flagged_only,
    ))
    query |= {"offset": max(offset, 0), "limit": min(max(limit, 1), _MAX_RESULTS)}
    try:
        return (await fetch("emails/search", body=query))["items"]
    except DataError as error:
        return [{"error": str(error)}]


@tool
async def read_email(
    email_id: Annotated[str, "id returned by search_emails"],
) -> dict:
    """Read one saved email, including its recipients, plain text body and any triage decision."""
    # The ID becomes part of the URL.
    if not re.fullmatch(r"[0-9a-f]{64}", email_id):
        return _NOT_FOUND
    try:
        item = await saved_email(email_id)
    except DataError as error:
        return _NOT_FOUND if error.status == 404 else {"error": str(error)}
    # The API also finds deleted emails, in the archive.
    if "deletedAt" in item:
        return _NOT_FOUND
    data = item["data"]
    body = data.get("body") or ""
    return {
        **data,
        **({"agent": item["agent"]} if "agent" in item else {}),
        "id": item["id"],
        "mailbox": item["mailbox"],
        "body": body[:_MAX_BODY_CHARS],
        "bodyTruncated": len(body) > _MAX_BODY_CHARS,
    }
