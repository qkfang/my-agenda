"""Reads the saved data through the Function App's data APIs. The agent has no access to the database.

DATA_KEY is the key of the mailData function, which can only read.
"""

import os

import aiohttp


class DataError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


async def fetch(path: str, params: dict | None = None, body: dict | None = None):
    """A GET of /api/data/<path>, or with a body, a POST."""
    url = f"{os.environ['FUNCTION_URL'].rstrip('/')}/api/data/{path}"
    headers = {"x-functions-key": os.environ["DATA_KEY"]}
    async with aiohttp.ClientSession(headers=headers, timeout=aiohttp.ClientTimeout(total=90)) as http:
        async with http.request("GET" if body is None else "POST", url, params=params, json=body) as response:
            if response.ok:
                return await response.json()
            try:
                message = (await response.json(content_type=None))["error"]
            except (ValueError, KeyError, TypeError):
                message = f"The data service returned HTTP {response.status}."
            raise DataError(response.status, message)
