import os
import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import action_tools
from action_tools import event_times


class EventTimesTest(unittest.TestCase):
    def test_converts_local_times_to_utc_following_daylight_saving(self):
        self.assertEqual(event_times("2026-12-27T15:00", "", "Australia/Sydney", False),
                         ("2026-12-27T04:00:00Z", "2026-12-27T05:00:00Z"))
        self.assertEqual(event_times("2026-06-27T15:00", "2026-06-27T15:30", "Australia/Sydney", False),
                         ("2026-06-27T05:00:00Z", "2026-06-27T05:30:00Z"))

    def test_an_all_day_event_ends_at_the_midnight_after_its_last_day(self):
        self.assertEqual(event_times("2026-12-31", "", "Australia/Sydney", True),
                         ("2026-12-31T00:00:00Z", "2027-01-01T00:00:00Z"))


class Response:
    ok, status = False, 400

    async def json(self, **_):
        return {"error": "Invalid request."}

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return False


class ProposalTest(unittest.IsolatedAsyncioTestCase):
    async def test_messages_the_phone_with_its_own_key(self):
        sent = {}

        class Session(Response):
            def __init__(self, headers, **_):
                sent["headers"] = headers

            def post(self, url, json):
                sent.update(url=url, json=json)
                reply = Response()
                reply.ok = True
                return reply

        with patch.dict(os.environ, {"FUNCTION_URL": "https://func.example", "MESSAGE_KEY": "key"}), \
                patch.object(action_tools.aiohttp, "ClientSession", Session):
            result = await action_tools.send_phone_message.func(text="Hello")
        self.assertEqual(result, {"status": "Sent."})
        self.assertEqual((sent["url"], sent["headers"], sent["json"]),
                         ("https://func.example/api/messages", {"x-functions-key": "key"}, {"text": "Hello"}))

    async def test_the_tools_propose_changes_in_the_shape_the_function_app_takes(self):
        with patch.object(action_tools, "propose", AsyncMock(return_value={})) as propose:
            await action_tools.draft_email.func(mailbox="home", subject="Hi", body="Hello", to=["a@b.com"])
            await action_tools.create_calendar_event.func(
                mailbox="home", subject="Lunch", start="2026-12-27T12:00", time_zone="UTC")
        draft, event = [call.args[0] for call in propose.await_args_list]
        self.assertEqual(draft["draft"], {"to": ["a@b.com"], "cc": [], "subject": "Hi", "body": "Hello"})
        self.assertEqual(event["event"]["end"], "2026-12-27T13:00:00Z")
        self.assertNotIn("calendarId", event)
        self.assertNotIn("repeat", event["event"])

    async def test_a_repeating_event_keeps_its_time_in_the_users_zone(self):
        with patch.object(action_tools, "propose", AsyncMock(return_value={})) as propose:
            await action_tools.create_calendar_event.func(
                mailbox="home", subject="Bins", start="2026-12-28T07:00", time_zone="Australia/Sydney",
                repeat={"every": "week", "interval": 2})
        self.assertEqual(propose.await_args.args[0]["event"]["repeat"],
                         {"every": "week", "interval": 2, "timeZone": "Australia/Sydney"})

    async def test_proposes_task_changes(self):
        with patch.object(action_tools, "propose", AsyncMock(return_value={})) as propose:
            await action_tools.change_task.func(action="create", mailbox="home", title="Milk", list_name="Shopping")
            await action_tools.change_task.func(action="update", task_id="t1", due="none")
            await action_tools.change_task.func(action="reopen", task_id="t1")
            self.assertIn("error", await action_tools.change_task.func(action="send", task_id="t1"))
        self.assertEqual([call.args[0] for call in propose.await_args_list], [
            {"type": "task", "action": "create", "mailbox": "home", "task": {"title": "Milk"}, "list": "Shopping"},
            {"type": "task", "id": "t1", "action": "update", "task": {"due": None}},
            {"type": "task", "id": "t1", "action": "complete", "value": False},
        ])

    async def test_says_whether_the_change_still_waits_for_approval(self):
        for status, expected in (("done", "Saved"), ("running", "shortly"), ("pending", "Waiting")):
            with patch.object(action_tools, "_post", AsyncMock(return_value=(None, {"action": {"status": status}}))):
                self.assertIn(expected, (await action_tools.propose({}))["status"])

    async def test_proposes_with_the_proposals_key_and_reports_a_refusal(self):
        sent = {}

        class Session(Response):
            def __init__(self, headers, **_):
                sent["headers"] = headers

            def post(self, url, json):
                sent.update(url=url, json=json)
                return Response()

        with patch.dict(os.environ, {"FUNCTION_URL": "https://func.example/", "PROPOSALS_KEY": "key"}), \
                patch.object(action_tools.aiohttp, "ClientSession", Session):
            result = await action_tools.propose({"type": "email"})
        self.assertEqual(result, {"error": "Invalid request."})
        self.assertEqual(sent["url"], "https://func.example/api/proposals")
        self.assertEqual(sent["headers"], {"x-functions-key": "key"})
        self.assertEqual(sent["json"]["requestedBy"], "assistant-agent")


if __name__ == "__main__":
    unittest.main()
