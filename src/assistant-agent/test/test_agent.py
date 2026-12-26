import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("COPILOT_GITHUB_TOKEN", "not-used")

from agent_framework import Message

import agent
import web_tools


class ReopenedChatTest(unittest.IsolatedAsyncioTestCase):
    async def test_earlier_turns_say_who_spoke_and_only_the_users_links_open(self):
        web_tools._allowed.clear()
        context = SimpleNamespace(session=None, messages=[
            Message(role="user", contents=["Read https://example.com/"]),
            Message(role="assistant", contents=["It links to https://other.example/"]),
            Message(role="user", contents=["And now?"]),
        ])
        await agent._allow_user_links(context, AsyncMock())
        await agent._send_new_messages_only(context, AsyncMock())

        self.assertEqual([m.text for m in context.messages], [
            "Earlier, the user said: Read https://example.com/",
            "Earlier, you said: It links to https://other.example/",
            "And now?",
        ])
        self.assertEqual(web_tools._allowed, {"https://example.com/"})


if __name__ == "__main__":
    unittest.main()
