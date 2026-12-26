"""Tools that propose a change to the Function App. The user approves it before anything happens."""

import os
from datetime import date, datetime, timedelta, timezone
from typing import Annotated
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import aiohttp
from agent_framework import tool

_AGENT_NAME = "assistant-agent"


async def propose(action: dict) -> dict:
    """Queues a change for the user's approval."""
    url = f"{os.environ['FUNCTION_URL'].rstrip('/')}/api/proposals"
    headers = {"x-functions-key": os.environ["PROPOSALS_KEY"]}
    async with aiohttp.ClientSession(headers=headers, timeout=aiohttp.ClientTimeout(total=90)) as http:
        async with http.post(url, json={**action, "requestedBy": _AGENT_NAME}) as response:
            if response.ok:
                return {"status": "Waiting for the user's approval. Nothing has changed yet."}
            try:
                message = (await response.json(content_type=None))["error"]
            except (ValueError, KeyError, TypeError):
                message = f"The mail service returned HTTP {response.status}."
            return {"error": message}


def event_times(start: str, end: str, time_zone: str, all_day: bool) -> tuple[str, str]:
    """The event's start and end as the Function App takes them, in UTC."""
    if all_day:
        # An all-day event is saved as dates, up to the midnight after its last day.
        first = date.fromisoformat(start[:10])
        last = date.fromisoformat((end or start)[:10])
        return f"{first}T00:00:00Z", f"{last + timedelta(days=1)}T00:00:00Z"
    zone = ZoneInfo(time_zone)

    def utc(value: datetime) -> str:
        if value.tzinfo is None:
            value = value.replace(tzinfo=zone)
        return value.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    begins = utc(datetime.fromisoformat(start))
    if end:
        return begins, utc(datetime.fromisoformat(end))
    # Added in UTC, so the hour is a real one when the clocks change.
    return begins, utc(datetime.fromisoformat(begins) + timedelta(hours=1))


@tool
async def create_calendar_event(
    mailbox: Annotated[str, "Mailbox name from list_mailboxes"],
    subject: Annotated[str, "Title of the event"],
    start: Annotated[str, "Local start, e.g. 2026-01-31T15:00, or the first date of an all-day event"],
    time_zone: Annotated[str, "The user's IANA time zone, e.g. Australia/Sydney"],
    end: Annotated[str, "Local end, or the last date of an all-day event; empty for one hour or one day"] = "",
    location: str = "",
    all_day: bool = False,
    calendar: Annotated[str, "Name of one of the mailbox's calendars; empty for its default"] = "",
) -> dict:
    """Propose a new calendar event without attendees, for the user to approve."""
    try:
        begins, ends = event_times(start, end, time_zone, all_day)
    except (ValueError, ZoneInfoNotFoundError):
        return {"error": "Give the times as 2026-01-31T15:00 and the zone as an IANA name."}
    return await propose({
        "type": "calendar",
        "action": "create",
        "mailbox": mailbox,
        **({"calendar": calendar} if calendar else {}),
        "event": {"subject": subject, "start": begins, "end": ends, "isAllDay": all_day, "location": location},
    })


@tool
async def draft_email(
    mailbox: Annotated[str, "Mailbox name from list_mailboxes to write from"],
    subject: str,
    body: Annotated[str, "The whole message as plain text"],
    to: Annotated[list[str] | None, "Recipients' email addresses; leave out if unknown"] = None,
    cc: list[str] | None = None,
) -> dict:
    """Propose a draft email, for the user to approve. Once approved it is saved to Drafts and is not sent."""
    return await propose({
        "type": "email",
        "action": "draft",
        "mailbox": mailbox,
        "draft": {"to": to or [], "cc": cc or [], "subject": subject, "body": body},
    })
