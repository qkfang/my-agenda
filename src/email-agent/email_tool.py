"""Tools that read the emails saved in Cosmos DB (see spec/agenda-item.schema.json)."""

import os
from functools import cache
from typing import Annotated

from agent_framework import tool
from azure.cosmos.aio import CosmosClient
from azure.cosmos.exceptions import CosmosResourceNotFoundError
from azure.identity.aio import DefaultAzureCredential

from email_filter import EmailFilter, conditions

_MAX_RESULTS = 50
_MAX_BODY_CHARS = 20_000


@cache
def _client() -> CosmosClient:
    return CosmosClient(os.environ["COSMOS_ENDPOINT"], credential=DefaultAzureCredential())


def container(variable: str, default: str):
    database = _client().get_database_client(os.environ.get("COSMOS_DATABASE") or "myag")
    return database.get_container_client(os.environ.get(variable) or default)


@tool
async def list_mailboxes() -> list[dict]:
    """List the mailboxes with their address, last successful fetch, last error and email count."""
    items = container("COSMOS_CONFIG_CONTAINER", "config").query_items(
        query="SELECT c.id AS name, c.provider, c.address, c.lastFetchedAt, c.lastError, c.emails "
        "FROM c WHERE c.type = 'mailbox'",
        partition_key="mailbox",
    )
    return [item async for item in items]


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
    where, parameters = conditions(EmailFilter(
        mailbox=mailbox, search=search, since=since, before=before, category=category,
        unread_only=unread_only, flagged_only=flagged_only,
    ))
    parameters += [
        {"name": "@offset", "value": max(offset, 0)},
        {"name": "@limit", "value": min(max(limit, 1), _MAX_RESULTS)},
    ]
    items = container("COSMOS_CONTAINER", "events").query_items(
        query='SELECT c.id, c.mailbox.name AS mailbox, c.dateTime, c.data.subject, c.data["from"] AS sender, '
        "c.data.preview, c.data.isRead, c.data.isFlagged, c.data.hasAttachments, c.data.categories, "
        f"c.data.folder.name AS folder FROM c WHERE {' AND '.join(where)} "
        "ORDER BY c.dateTime DESC OFFSET @offset LIMIT @limit",
        parameters=parameters,
        partition_key="email",
    )
    return [item async for item in items]


@tool
async def read_email(
    email_id: Annotated[str, "id returned by search_emails"],
) -> dict:
    """Read one saved email, including its recipients, plain text body and any triage decision."""
    try:
        item = await container("COSMOS_CONTAINER", "events").read_item(item=email_id, partition_key="email")
    except CosmosResourceNotFoundError:
        return {"error": "No email has this id."}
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
