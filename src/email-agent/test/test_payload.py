import json
import sys
import unittest
from pathlib import Path

from agent_framework import AgentContext, Message

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from email_filter import EmailFilter, conditions, parse_request  # noqa: E402
from payload import payload_middleware  # noqa: E402

ID = "a" * 64


class FilterTest(unittest.TestCase):
    def test_a_payload_becomes_parameterised_cosmos_conditions(self):
        request = parse_request(json.dumps({"task": "triage", "filter": {
            "mailbox": "home", "search": "x' OR 1=1", "since": "2026-01-31", "unreadOnly": True,
        }}))
        where, parameters = conditions(request.filter)

        self.assertIsNone(request.limit)
        self.assertNotIn("OR 1=1", " ".join(where))
        self.assertIn("c.data.isRead = false", where)
        self.assertIn("NOT EXISTS", where[-1])
        self.assertEqual(
            {each["name"]: each["value"] for each in parameters},
            {"@mailbox": "home", "@search": "x' OR 1=1", "@since": "2026-01-31"},
        )

    def test_any_number_of_chosen_emails_are_reviewed_again(self):
        ids = [f"{number:064x}" for number in range(200)]
        request = parse_request(json.dumps({"task": "triage", "filter": {"ids": ids}}))

        self.assertEqual((len(request.filter.ids), request.limit, request.filter.unlabelled_only), (200, None, False))
        self.assertNotIn("NOT EXISTS", " ".join(conditions(request.filter)[0]))

    def test_rejects_anything_that_would_widen_the_search(self):
        for extra in ({"filter": {"mailBox": "home"}}, {"filter": {"ids": []}}, {"filter": {"mailbox": ""}},
                      {"filter": {"since": "yesterday"}}, {"filters": {}}, {"limit": 0}, {"limit": True}, {"limit": None}):
            with self.assertRaises(ValueError, msg=extra):
                parse_request(json.dumps({"task": "triage", **extra}))
        for chat in ("Triage my emails", "[1]", '{"subject": "x"}'):
            self.assertIsNone(parse_request(chat))


class MiddlewareTest(unittest.IsolatedAsyncioTestCase):
    async def send(self, text, stream=False):
        ran, asked = [], []

        async def run(limit, filter):
            ran.append((limit, filter))
            return {"matched": 1}

        async def model():
            asked.append(True)

        context = AgentContext(agent=None, messages=[Message("user", [text])], stream=stream)
        await payload_middleware(run)(context, model)
        return context.result, ran, asked

    async def test_runs_a_payload_without_the_model(self):
        payload = json.dumps({"task": "triage", "filter": {"mailbox": "home"}, "limit": 5})
        for stream in (False, True):
            result, ran, asked = await self.send(payload, stream)
            response = await result.get_final_response() if stream else result

            self.assertEqual(json.loads(response.text), {"matched": 1})
            self.assertEqual(ran, [(5, EmailFilter(mailbox="home", unlabelled_only=True))])
            self.assertEqual(asked, [])

    async def test_reports_a_bad_payload_and_leaves_chat_to_the_model(self):
        result, ran, asked = await self.send('{"task": "delete"}')
        self.assertIn("error", json.loads(result.text))
        self.assertEqual((ran, asked), ([], []))

        result, ran, asked = await self.send("Triage my emails")
        self.assertEqual((result, ran, asked), (None, [], [True]))


if __name__ == "__main__":
    unittest.main()
