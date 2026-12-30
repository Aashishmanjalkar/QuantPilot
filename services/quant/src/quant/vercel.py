"""ASGI entry point on Vercel, where only /tmp is writable (docs/deployment-vercel.md)."""

import os

import yfinance

os.environ.setdefault("QUANT_CACHE_PATH", "/tmp/bars.db")
# Where yfinance keeps its own timezone and cookie caches.
yfinance.set_tz_cache_location("/tmp/yfinance")

from quant.main import app  # noqa: E402  (after the settings above)

__all__ = ["app"]
