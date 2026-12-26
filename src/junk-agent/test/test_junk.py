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

import junk  # noqa: E402
from agent import payload_middleware  # noqa: E402

ID = "a" * 64


class Junk:
    """The saved junk, already newest first."""

    def __init__(self, *ids):
        self.items = [{"id": id, "mailbox": {"name": "home"}, "data": {"subject": id}} for id in ids]

    async def query_items(self, **_):
        for item in self.items:
            yield item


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
        app.router.add_post("/api/junk-labels", labels)
        async with TestServer(app) as server:
            settings = {"FUNCTION_URL": str(server.make_url("/")), "JUNK_KEY": "key"}
            with mock.patch.dict(os.environ, settings), mock.patch.object(junk, "container", lambda: emails):
                return await junk.check_junk(model, model, limit, junk.JunkFilter()), posted

    async def test_labels_each_email_up_to_the_limit(self):
        report, posted = await self.check(Junk("a", "b"), Model(), limit=1)

        note = {"name": "junk-agent", "reasoning": "A real receipt."}
        self.assertEqual(posted, [("key", {"id": "a", "label": "Normal", "agent": note})])
        self.assertEqual((report["counts"], report["remaining"]), ({"Junk": 0, "Normal": 1}, 1))

    async def test_saves_nothing_for_an_unknown_label_and_stops_after_repeated_failures(self):
        report, posted = await self.check(Junk(*"abcde"), Model(reply='{"label": "Delete"}'))

        self.assertEqual(posted, [])
        self.assertEqual(len(report["failed"]), 3)
        self.assertIn("stopped", report)


class RequestTest(unittest.IsolatedAsyncioTestCase):
    def test_a_request_becomes_a_filter(self):
        filter, limit = junk.parse_request(json.dumps({"task": "junk", "filter": {"mailbox": "home"}}))
        self.assertEqual((filter, limit), (junk.JunkFilter(mailbox="home", unlabelled_only=True), 20))
        self.assertIn("NOT IS_DEFINED(c.agent.label)", junk.query(filter)[0])

        filter, limit = junk.parse_request(json.dumps({"task": "junk", "filter": {"ids": [ID]}}))
        self.assertEqual((filter.unlabelled_only, limit), (False, 1))

        for extra in ({"filter": {"mailBox": "x"}}, {"filter": {"ids": []}}, {"limit": 51}):
            with self.assertRaises(ValueError, msg=extra):
                junk.parse_request(json.dumps({"task": "junk", **extra}))
        with self.assertRaises(ValueError):
            junk.parse_request('{"task": "triage"}')
        self.assertIsNone(junk.parse_request("Check my junk"))

    async def test_a_request_runs_without_the_model(self):
        ran = []

        async def run(limit, filter):
            ran.append(limit)
            return {"matched": 0}

        async def model():
            self.fail("The model must not be asked.")

        context = AgentContext(agent=None, messages=[Message("user", ['{"task": "junk"}'])])
        await payload_middleware(run)(context, model)
        self.assertEqual((json.loads(context.result.text), ran), ({"matched": 0}, [20]))


if __name__ == "__main__":
    unittest.main()
