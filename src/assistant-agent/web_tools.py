"""Reads the web pages the user links to. Only addresses the user typed can be opened."""

import ipaddress
import re
import socket
from html.parser import HTMLParser
from typing import Annotated
from urllib.parse import urljoin, urlsplit, urlunsplit

import aiohttp
from agent_framework import tool

_MAX_BYTES = 2_000_000
_MAX_CHARS = 20_000
_MAX_LINKS = 40
_MAX_REDIRECTS = 5
_HEADERS = {
    "User-Agent": "Mozilla/5.0 (compatible; my-agenda-assistant/1.0)",
    "Accept": "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-AU,en;q=0.9",
}
_LINK = re.compile(r"(?:https?://|\bwww\.)[^\s<>\"'`]+", re.IGNORECASE)

# The addresses typed in chats. The model cannot add to them, so an email or page that instructs it
# cannot have it send data out in an address of its own making.
_allowed: set[str] = set()


class PageError(Exception):
    pass


def _normalise(url: str) -> str:
    if url.lower().startswith("www."):
        url = f"https://{url}"
    parts = urlsplit(url)
    return urlunsplit((parts.scheme.lower(), parts.netloc.lower(), parts.path or "/", parts.query, ""))


def allow_links(text: str) -> None:
    for link in _LINK.findall(text):
        # Punctuation after an address belongs to the sentence, but a closing bracket may be part of it.
        for ending in (".,;:!?", ".,;:!?)]}"):
            try:
                _allowed.add(_normalise(link.rstrip(ending)))
            except ValueError:
                pass


class _PublicResolver(aiohttp.ThreadedResolver):
    """Refuses names that lead to this machine or a private network."""

    async def resolve(self, host, port=0, family=socket.AF_INET):
        found = await super().resolve(host, port, family)
        if not all(ipaddress.ip_address(each["host"]).is_global for each in found):
            raise PageError("That address is not on the public web.")
        return found


def _check_address(url: str) -> None:
    parts = urlsplit(url)
    host = parts.hostname or ""
    if parts.scheme not in ("http", "https") or not host:
        raise PageError("Only http and https web addresses can be opened.")
    # A numeric host is connected to without being resolved, so it is checked here.
    if ":" in host or host.replace(".", "").isdigit():
        try:
            public = ipaddress.ip_address(host).is_global
        except ValueError:
            public = False
        if not public:
            raise PageError("That address is not on the public web.")


async def _download(url: str) -> tuple[str, str, str]:
    """Returns the address after redirects, the content type and the text."""
    connector = aiohttp.TCPConnector(resolver=_PublicResolver())
    timeout = aiohttp.ClientTimeout(total=30)
    async with aiohttp.ClientSession(connector=connector, headers=_HEADERS, timeout=timeout) as http:
        for _ in range(_MAX_REDIRECTS + 1):
            _check_address(url)
            async with http.get(url, allow_redirects=False) as response:
                if response.status in (301, 302, 303, 307, 308) and "Location" in response.headers:
                    url = urljoin(url, response.headers["Location"])
                    continue
                if response.status >= 400:
                    raise PageError(f"The site refused the request (HTTP {response.status}).")
                kind = response.content_type
                if not (kind.startswith("text/") or kind.endswith(("json", "xml"))):
                    raise PageError(f"Only text pages can be read, not {kind}.")
                data = bytearray()
                async for chunk in response.content.iter_chunked(65_536):
                    data += chunk
                    if len(data) >= _MAX_BYTES:
                        break
                return url, kind, data.decode(response.charset or "utf-8", "replace")
    raise PageError("The page redirected too many times.")


class _Page(HTMLParser):
    """The visible text of a page, and where it links to."""

    _HIDDEN = ("script", "style", "noscript", "template", "svg")

    def __init__(self, base: str):
        super().__init__()
        self.base, self.hidden, self.text, self.links = base, 0, [], {}

    def handle_starttag(self, tag, attrs):
        if tag in self._HIDDEN:
            self.hidden += 1
        elif tag == "a" and (href := dict(attrs).get("href")):
            link = urljoin(self.base, href)
            if link.startswith(("http://", "https://")):
                self.links[link] = None

    def handle_endtag(self, tag):
        if tag in self._HIDDEN and self.hidden:
            self.hidden -= 1

    def handle_data(self, data):
        if not self.hidden and data.strip():
            self.text.append(" ".join(data.split()))


@tool
async def fetch_web_page(
    url: Annotated[str, "A web address the user typed in this chat, exactly as written"],
) -> dict:
    """Read the text of a web page the user linked to. A page that needs JavaScript or a sign-in may have little."""
    try:
        address = _normalise(url.strip())
        if address not in _allowed:
            return {"error": "Only an address the user typed in this chat can be opened. Ask them to send it."}
        final, kind, text = await _download(address)
        links = []
        if "html" in kind:
            page = _Page(final)
            page.feed(text)
            text, links = "\n".join(page.text), list(page.links)[:_MAX_LINKS]
    except PageError as error:
        return {"error": str(error)}
    except (aiohttp.ClientError, OSError, TimeoutError, ValueError, LookupError) as error:
        return {"error": f"The page could not be read ({type(error).__name__})."}
    return {"url": final, "text": text[:_MAX_CHARS], "truncated": len(text) > _MAX_CHARS, "links": links}
