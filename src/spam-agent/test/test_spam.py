import json
import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from agent_framework import AgentContext, Message
from aiohttp import web
from aiohttp.test_utils import TestServer

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import spam  # noqa: E402
from agent import payload_middleware  # noqa: E402

ID = "a" * 64


class Spam:
    """The saved spam, already newest first."""

    def __init__(self, *ids):
        self.items = [{"id": id, "mailbox": {"name": "home"}, "data": {"subject": id}} for id in ids]

    async def search(self, request):
        """The Function App's spam search."""
        found = [{"id": item["id"], "mailbox": "home", "subject": item["data"]["subject"]} for item in self.items]
        return web.json_response({"items": found})

    async def read(self, request):
        return web.json_response(next(item for item in self.items if item["id"] == request.match_info["id"]))


class Model:
    """Stands in for both the classifier agent and the Copilot client."""

    def __init__(self, reply='{"label": "normal", "reason": "A real\\nreceipt."}'):
        self.reply = reply

    def create_session(self):
        return SimpleNamespace(service_session_id=None)

    async def run(self, email, session):
        return SimpleNamespace(text=self.reply, additional_properties={})

    async def delete_session(self, session_id):
        pass


class CheckTest(unittest.IsolatedAsyncioTestCase):
    async def check(self, emails, model, limit=20):
        posted = []

        async def labels(request):
            posted.append((request.headers["x-functions-key"], await request.json()))
            return web.json_response({})

        app = web.Application()
        app.router.add_post("/api/spam-labels", labels)
        app.router.add_post("/api/data/spam/search", emails.search)
        app.router.add_get("/api/data/spam/{id}", emails.read)
        async with TestServer(app) as server:
            settings = {"FUNCTION_URL": str(server.make_url("/")), "SPAM_KEY": "key", "DATA_KEY": "read-key"}
            with mock.patch.dict(os.environ, settings):
                return await spam.check_spam(model, model, limit, spam.SpamFilter()), posted

    async def test_labels_each_email_up_to_the_limit(self):
        report, posted = await self.check(Spam("a", "b"), Model(), limit=1)

        note = {"name": "spam-agent", "reasoning": "A real receipt."}
        self.assertEqual(posted, [("key", {"id": "a", "label": "Normal", "agent": note})])
        self.assertEqual((report["counts"], report["remaining"]), ({"Spam": 0, "Normal": 1}, 1))

    async def test_checks_every_email_without_a_limit(self):
        report, posted = await self.check(Spam(*map(str, range(60))), Model(), limit=None)

        self.assertEqual((len(posted), report["remaining"]), (60, 0))

    async def test_saves_nothing_for_an_unknown_label_and_stops_after_repeated_failures(self):
        report, posted = await self.check(Spam(*"abcde"), Model(reply='{"label": "Delete"}'))

        self.assertEqual(posted, [])
        self.assertEqual(len(report["failed"]), 3)
        self.assertIn("stopped", report)


class RequestTest(unittest.IsolatedAsyncioTestCase):
    def test_a_request_becomes_a_filter(self):
        filter, limit = spam.parse_request(json.dumps({"task": "spam", "filter": {"mailbox": "home"}}))
        self.assertEqual((filter, limit), (spam.SpamFilter(mailbox="home", unlabelled_only=True), None))
        self.assertEqual(spam.to_search(filter), {"mailbox": "home", "unlabelledOnly": True})

        filter, limit = spam.parse_request(json.dumps({"task": "spam", "filter": {"ids": [ID]}}))
        self.assertEqual((filter.unlabelled_only, limit), (False, None))

        for extra in ({"filter": {"mailBox": "x"}}, {"filter": {"ids": []}}, {"limit": 0}):
            with self.assertRaises(ValueError, msg=extra):
                spam.parse_request(json.dumps({"task": "spam", **extra}))
        with self.assertRaises(ValueError):
            spam.parse_request('{"task": "triage"}')
        self.assertIsNone(spam.parse_request("Check my spam"))

    async def test_a_request_runs_without_the_model(self):
        ran = []

        async def run(limit, filter):
            ran.append(limit)
            return {"matched": 0}

        async def model():
            self.fail("The model must not be asked.")

        context = AgentContext(agent=None, messages=[Message("user", ['{"task": "spam"}'])])
        await payload_middleware(run)(context, model)
        self.assertEqual((json.loads(context.result.text), ran), ({"matched": 0}, [None]))


if __name__ == "__main__":
    unittest.main()
