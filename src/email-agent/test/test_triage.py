import json
import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from aiohttp import web
from aiohttp.test_utils import TestServer

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import triage  # noqa: E402
from email_filter import EmailFilter  # noqa: E402


class Emails:
    """The saved emails, already newest first."""

    def __init__(self, *emails):
        self.items = {
            email_id: {"id": email_id, "mailbox": {"name": mailbox}, "data": {"subject": email_id}}
            for email_id, mailbox in emails
        }
        self.searches = []

    async def search(self, request):
        """The Function App's email search."""
        self.searches.append((request.headers["x-functions-key"], await request.json()))
        found = [{"id": item["id"], "mailbox": item["mailbox"]["name"]} for item in self.items.values()]
        return web.json_response({"items": found})

    async def read(self, request):
        return web.json_response(self.items[request.match_info["id"]])


class Model:
    """Stands in for both the classifier agent and the Copilot client."""

    def __init__(self, reply='{"label": "clean", "reason": "An advert."}'):
        self.reply, self.reviewed, self.deleted = reply, [], []

    def create_session(self):
        return SimpleNamespace(service_session_id=None)

    async def run(self, email, session):
        self.reviewed.append(json.loads(email)["subject"])
        session.service_session_id = f"session-{len(self.reviewed)}"
        return SimpleNamespace(text=self.reply, additional_properties={"model": "gpt-x"})

    async def delete_session(self, session_id):
        self.deleted.append(session_id)


class TriageTest(unittest.IsolatedAsyncioTestCase):
    async def test_a_new_review_replaces_the_earlier_triage_label(self):
        emails = Emails(("a", "home"))
        emails.items["a"]["data"]["categories"] = ["Bills", "action", "Info"]
        _, posted = await self.run_triage(emails, Model())

        self.assertEqual(
            [(body["action"], body["category"]) for _, body in posted],
            [("addCategory", "Clean"), ("removeCategory", "action"), ("removeCategory", "Info")],
        )

    async def run_triage(self, emails, model, limit=20, statuses=None):
        posted = []

        async def actions(request):
            body = await request.json()
            posted.append((request.headers["x-functions-key"], body))
            status = (statuses or {}).get(body["id"], 200)
            return web.json_response({} if status == 200 else {"error": f"Failed {status}"}, status=status)

        app = web.Application()
        app.router.add_post("/api/actions", actions)
        app.router.add_post("/api/data/emails/search", emails.search)
        app.router.add_get("/api/data/items/email/{id}", emails.read)
        async with TestServer(app) as server:
            settings = {"FUNCTION_URL": str(server.make_url("/")), "FUNCTION_KEY": "key", "DATA_KEY": "read-key",
                        "FOUNDRY_AGENT_SESSION_ID": "vm-1"}
            with mock.patch.dict(os.environ, settings):
                return await triage.triage(model, model, limit, EmailFilter(unlabelled_only=True)), posted

    async def test_finds_the_emails_through_the_data_api_with_its_own_key(self):
        emails = Emails(("a", "home"))
        await self.run_triage(emails, Model())

        self.assertEqual(emails.searches, [("read-key", {"unlabelledOnly": True})])

    async def test_labels_each_email_up_to_the_limit(self):
        model = Model(reply='{"label": "clean", "reason": "An advert.\\nFor shoes."}')
        report, posted = await self.run_triage(Emails(("a", "home"), ("b", "home"), ("c", "home")), model, limit=2)

        note = {"name": "email-agent", "reasoning": "An advert. For shoes.", "model": "gpt-x", "sessionId": "vm-1"}
        self.assertEqual(
            posted[0],
            ("key", {"type": "email", "action": "addCategory", "id": "a", "category": "Clean", "agent": note}),
        )
        self.assertEqual(report["counts"], {"Action": 0, "Info": 0, "Clean": 2})
        self.assertEqual(report["remaining"], 1)
        self.assertEqual(model.deleted, ["session-1", "session-2"])

    async def test_reviews_every_email_without_a_limit(self):
        emails = Emails(*((str(number), "home") for number in range(60)))
        report, _ = await self.run_triage(emails, Model(), limit=None)

        self.assertEqual((len(report["labelled"]), report["remaining"]), (60, 0))

    async def test_a_broken_mailbox_or_a_missing_email_does_not_block_the_rest(self):
        emails = Emails(("gone", "home"), ("a", "work"), ("b", "work"), ("c", "home"))
        model = Model()
        report, _ = await self.run_triage(emails, model, statuses={"gone": 404, "a": 409})

        self.assertEqual(model.reviewed, ["gone", "a", "c"])
        self.assertEqual([email["subject"] for email in report["labelled"]], ["c"])
        self.assertEqual(report["skippedMailboxes"], {"work": "Failed 409"})

    async def test_stops_after_repeated_failures_without_labelling(self):
        model = Model(reply='{"label": "Delete"}')
        report, posted = await self.run_triage(Emails(*((name, "home") for name in "abcde")), model)

        self.assertEqual(model.reviewed, ["a", "b", "c"])
        self.assertEqual(posted, [])
        self.assertIn("stopped", report)


if __name__ == "__main__":
    unittest.main()
