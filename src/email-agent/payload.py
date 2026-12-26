"""Runs a structured request directly, so the model cannot misread or drop its filter."""

import json
from collections.abc import Awaitable, Callable

from agent_framework import (
    AgentContext,
    AgentResponse,
    AgentResponseUpdate,
    Content,
    Message,
    ResponseStream,
    agent_middleware,
)

from email_filter import EmailFilter, parse_request


def payload_middleware(run: Callable[[int | None, EmailFilter], Awaitable[dict]]):
    """Answers a structured request with the triage report as JSON; chat goes on to the model."""

    @agent_middleware
    async def handle_payload(context: AgentContext, call_next) -> None:
        last = context.messages[-1] if context.messages else None
        text = last.text if last and last.role == "user" else ""
        try:
            request = parse_request(text)
        except ValueError as error:
            request, report = None, {"error": str(error)}
        else:
            if request is None:
                return await call_next()

        if request:
            report = await run(request.limit, request.filter)
        reply = Content.from_text(json.dumps(report, ensure_ascii=False))
        if not context.stream:
            context.result = AgentResponse(messages=[Message("assistant", [reply])])
            return

        async def updates():
            yield AgentResponseUpdate(role="assistant", contents=[reply])

        context.result = ResponseStream(updates(), finalizer=AgentResponse.from_updates)

    return handle_payload
