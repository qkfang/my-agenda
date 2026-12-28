"""Tools that reach the Function App: proposing changes, which the user approves before anything happens
except for new calendar events and tasks, and messaging the user's phone."""

import os
from datetime import date, datetime, timedelta, timezone
from typing import Annotated
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import aiohttp
from agent_framework import tool

_AGENT_NAME = "assistant-agent"
_REPEAT = (
    'Only for a repeating event. {"every": "day", "week", "month" or "year"; "interval": 2 for every other one; '
    '"days": ["monday", ...] for every week; "week": "first", "second", "third", "fourth" or "last" with "days", '
    'for every month or year, e.g. the last friday; "until": "2026-12-31" or "count": number of times}. '
    'Every weekday is every week on monday to friday. The start must be the first time it happens; the day of the '
    'month and the month are taken from it.'
)


async def _post(path: str, key: str, body: dict) -> tuple[str | None, dict]:
    """Sends to the Function App. Returns why it refused, if it did, and otherwise its reply."""
    url = f"{os.environ['FUNCTION_URL'].rstrip('/')}/api/{path}"
    headers = {"x-functions-key": os.environ[key]}
    async with aiohttp.ClientSession(headers=headers, timeout=aiohttp.ClientTimeout(total=90)) as http:
        async with http.post(url, json=body) as response:
            try:
                reply = await response.json(content_type=None)
            except ValueError:
                reply = None
            reply = reply if isinstance(reply, dict) else {}
            if response.ok:
                return None, reply
            return reply.get("error") or f"The mail service returned HTTP {response.status}.", {}


async def propose(action: dict) -> dict:
    """Queues a change, which waits for the user's approval unless the Function App approves it at once."""
    error, reply = await _post("proposals", "PROPOSALS_KEY", {**action, "requestedBy": _AGENT_NAME})
    if error:
        return {"error": error}
    status = (reply.get("action") or {}).get("status")
    if status == "done":
        return {"status": "Saved. It needed no approval."}
    if status in ("approved", "running"):
        return {"status": "Approved without the user. It will be saved shortly."}
    return {"status": "Waiting for the user's approval. Nothing has changed yet."}


@tool
async def send_phone_message(text: Annotated[str, "The message as plain text, up to 3000 characters"]) -> dict:
    """Send a message to the user's own phone, on Telegram, when they ask for one."""
    error, _ = await _post("messages", "MESSAGE_KEY", {"text": text})
    return {"error": error} if error else {"status": "Sent."}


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
    repeat: Annotated[dict | None, _REPEAT] = None,
) -> dict:
    """Add a new calendar event without attendees, which may repeat. It is saved at once, without approval."""
    try:
        begins, ends = event_times(start, end, time_zone, all_day)
    except (ValueError, ZoneInfoNotFoundError):
        return {"error": "Give the times as 2026-01-31T15:00 and the zone as an IANA name."}
    event = {"subject": subject, "start": begins, "end": ends, "isAllDay": all_day, "location": location}
    if repeat:
        event["repeat"] = {**repeat, "timeZone": time_zone}
    return await propose({
        "type": "calendar",
        "action": "create",
        "mailbox": mailbox,
        **({"calendar": calendar} if calendar else {}),
        "event": event,
    })


@tool
async def change_task(
    action: Annotated[str, "create, update, complete, reopen or delete"],
    task_id: Annotated[str, "id returned by list_tasks; not for create"] = "",
    mailbox: Annotated[str, "Only for create: an Outlook or Hotmail mailbox name from list_mailboxes"] = "",
    title: str = "",
    due: Annotated[str, 'Due date, e.g. 2026-01-31; "none" to remove it'] = "",
    notes: str = "",
    importance: Annotated[str, "low, normal or high"] = "",
    list_name: Annotated[str, "Only for create: a task list's name; empty for the default list"] = "",
) -> dict:
    """Create a task, which is saved at once, or propose changing, completing, reopening or deleting one,
    for the user to approve.

    For update, give only what changes."""
    task = {key: value for key, value in
            {"title": title, "due": due, "notes": notes, "importance": importance}.items() if value}
    if task.get("due", "").lower() == "none":
        task["due"] = None
    if action == "create":
        return await propose({"type": "task", "action": "create", "mailbox": mailbox, "task": task,
                              **({"list": list_name} if list_name else {})})
    change = {"type": "task", "id": task_id}
    if action == "update":
        return await propose({**change, "action": "update", "task": task})
    if action in ("complete", "reopen"):
        return await propose({**change, "action": "complete", "value": action == "complete"})
    if action == "delete":
        return await propose({**change, "action": "delete"})
    return {"error": "The action is create, update, complete, reopen or delete."}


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
