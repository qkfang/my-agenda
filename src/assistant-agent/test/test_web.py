import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import web_tools
from web_tools import allow_links, fetch_web_page


class Response:
    content_type, charset = "text/html", "utf-8"

    def __init__(self, status=200, body="", headers=None):
        self.status, self.body, self.headers = status, body, headers or {}
        self.content = self

    async def iter_chunked(self, _):
        yield self.body.encode()

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return False


def site(*responses):
    """A session that answers with these in turn, and records what was asked for."""
    asked, replies = [], list(responses)

    class Session(Response):
        def __init__(self, **_):
            pass

        def get(self, url, **_):
            asked.append(url)
            return replies.pop(0)

    return asked, patch.multiple(web_tools.aiohttp, ClientSession=Session, TCPConnector=lambda **_: None)


class FetchTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        web_tools._allowed.clear()

    async def test_reads_only_addresses_the_user_typed(self):
        allow_links("add the date, https://www.Example.com/, and www.example.org/a.")
        page = "<style>x{}</style><h1>Worlds</h1><script>no()</script><p>April 27-30 <a href='/more'>More</a></p>"
        asked, fake = site(Response(body=page), Response(body="ok"))
        with fake:
            result = await fetch_web_page.func("https://www.example.com")
            await fetch_web_page.func("https://www.example.org/a")
            for other in ("https://www.example.com/?q=secret", "https://www.example.com/more", "https://evil.example/"):
                self.assertIn("typed", (await fetch_web_page.func(other))["error"], other)
        self.assertEqual(result["text"], "Worlds\nApril 27-30\nMore")
        self.assertEqual(result["links"], ["https://www.example.com/more"])
        self.assertEqual(asked, ["https://www.example.com/", "https://www.example.org/a"])

    async def test_never_opens_a_private_address_even_by_redirect(self):
        allow_links("http://127.0.0.1/ http://2130706433/ http://[::1]/ https://example.com/")
        metadata = "http://169.254.169.254/token"
        asked, fake = site(Response(302, headers={"Location": metadata}))
        with fake:
            for url in ("http://127.0.0.1/", "http://2130706433/", "http://[::1]/", "https://example.com/"):
                self.assertIn("public web", (await fetch_web_page.func(url))["error"], url)
        self.assertEqual(asked, ["https://example.com/"])

        found = [{"host": "10.0.0.5"}]
        with patch.object(web_tools.aiohttp.ThreadedResolver, "resolve", AsyncMock(return_value=found)):
            with self.assertRaises(web_tools.PageError):
                await web_tools._PublicResolver().resolve("internal.example")

    async def test_says_why_a_page_could_not_be_read(self):
        allow_links("https://example.com/")
        _, fake = site(Response(403))
        with fake:
            self.assertIn("HTTP 403", (await fetch_web_page.func("https://example.com/"))["error"])


if __name__ == "__main__":
    unittest.main()
