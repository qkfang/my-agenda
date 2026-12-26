import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import data_tools
from data_api import DataError


class DataToolsTest(unittest.IsolatedAsyncioTestCase):
    async def test_searches_send_only_the_given_conditions(self):
        with patch.object(data_tools, "fetch", AsyncMock(return_value={"items": []})) as fetch:
            await data_tools.search_emails.func(mailbox="home", limit=500)
            await data_tools.search_events.func(search="lunch")

        self.assertEqual(fetch.await_args_list[0].args, ("emails/search",))
        self.assertEqual(fetch.await_args_list[0].kwargs, {"body": {"mailbox": "home", "limit": 50}})
        self.assertEqual(fetch.await_args_list[1].kwargs, {"params": {"search": "lunch", "limit": "20"}})

    async def test_reads_only_saved_emails_and_never_another_path(self):
        missing = {"error": "No email has this id."}
        with patch.object(data_tools, "fetch", AsyncMock(return_value={"deletedAt": "2026-01-01"})) as fetch:
            self.assertEqual(await data_tools.read_email.func("../../approvals"), missing)
            fetch.assert_not_awaited()
            self.assertEqual(await data_tools.read_email.func("a" * 64), missing)
        with patch.object(data_tools, "fetch", AsyncMock(side_effect=DataError(404, "Not found."))):
            self.assertEqual(await data_tools.read_email.func("a" * 64), missing)


if __name__ == "__main__":
    unittest.main()
