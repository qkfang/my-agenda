"""Tools that read the emails and events saved in Cosmos DB (see spec/agenda-item.schema.json)."""

import os
from datetime import datetime, timezone
from functools import cache
from typing import Annotated

from agent_framework import tool
from azure.cosmos.aio import CosmosClient
from azure.cosmos.exceptions import CosmosResourceNotFoundError
from azure.identity.aio import DefaultAzureCredential

_MAX_RESULTS = 50
_MAX_BODY_CHARS = 20_000
_EMAIL_SEARCH = ("c.data.subject", "c.data.preview", "c.data.body", 'c.data["from"].name', 'c.data["from"].address')


@cache
def _client() -> CosmosClient:
    return CosmosClient(os.environ["COSMOS_ENDPOINT"], credential=DefaultAzureCredential())


def _container(variable: str, default: str):
    database = _client().get_database_client(os.environ.get("COSMOS_DATABASE") or "myag")
    return database.get_container_client(os.environ.get(variable) or default)


async def _query(kind: str, select: str, where: list[str], values: dict, order: str, limit: int) -> list[dict]:
    values = {**values, "@limit": min(max(limit, 1), _MAX_RESULTS)}
    items = _container("COSMOS_CONTAINER", "events").query_items(
        query=f"SELECT {select} FROM c WHERE {' AND '.join(where)} ORDER BY c.dateTime {order} OFFSET 0 LIMIT @limit",
        parameters=[{"name": name, "value": value} for name, value in values.items()],
        partition_key=kind,
    )
    return [item async for item in items]


@tool
async def list_mailboxes() -> list[dict]:
    """List the mailboxes with their address, last successful fetch and last error."""
    items = _container("COSMOS_CONFIG_CONTAINER", "config").query_items(
        query="SELECT c.id AS name, c.provider, c.address, c.lastFetchedAt, c.lastError "
        "FROM c WHERE c.type = 'mailbox'",
        partition_key="mailbox",
    )
    return [item async for item in items]


@tool
async def search_emails(
    search: Annotated[str, "One word or exact phrase to find in the subject, body or sender; empty for all"] = "",
    mailbox: Annotated[str, "Mailbox name from list_mailboxes; empty for all"] = "",
    since: Annotated[str, "Only received at or after this UTC date or time, e.g. 2026-01-31"] = "",
    limit: Annotated[int, f"Maximum results, up to {_MAX_RESULTS}"] = 20,
) -> list[dict]:
    """Search the saved emails, newest first. Returns summaries without bodies."""
    where, values = ["c.type = 'email'"], {}
    if search:
        where.append(f"({' OR '.join(f'CONTAINS({field}, @search, true)' for field in _EMAIL_SEARCH)})")
        values["@search"] = search
    if mailbox:
        where.append("c.mailbox.name = @mailbox")
        values["@mailbox"] = mailbox
    if since:
        where.append("c.dateTime >= @since")
        values["@since"] = since
    select = ('c.id, c.mailbox.name AS mailbox, c.dateTime, c.data.subject, c.data["from"] AS sender, '
              "c.data.preview, c.data.categories")
    return await _query("email", select, where, values, "DESC", limit)


@tool
async def read_email(email_id: Annotated[str, "id returned by search_emails"]) -> dict:
    """Read one saved email, including its recipients and plain text body."""
    try:
        item = await _container("COSMOS_CONTAINER", "events").read_item(item=email_id, partition_key="email")
    except CosmosResourceNotFoundError:
        return {"error": "No email has this id."}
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
    where = ["c.type = 'calendar'", 'c.data["end"] > @since']
    values = {"@since": since or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
    if before:
        where.append("c.dateTime < @before")
        values["@before"] = before
    if search:
        where.append("(CONTAINS(c.data.subject, @search, true) OR CONTAINS(c.data.location, @search, true))")
        values["@search"] = search
    select = ('c.mailbox.name AS mailbox, c.data.calendar.name AS calendar, c.data.subject, c.data.start, '
              'c.data["end"] AS endTime, c.data.isAllDay, c.data.isCancelled, c.data.location, c.data.categories')
    return await _query("calendar", select, where, values, "ASC", limit)
