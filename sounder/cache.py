"""Lightweight thread-safe pure-Python TTL cache (zero Redis dependency)."""

from __future__ import annotations

import threading
import time
from typing import Any


class TTLCache:
    """Simple in-process TTL key-value cache safe across Gunicorn threads."""

    def __init__(self, default_ttl: int = 45) -> None:
        self._default_ttl = default_ttl
        self._lock = threading.RLock()
        self._store: dict[str, tuple[float, Any]] = {}

    def get(self, key: str) -> Any | None:
        now = time.monotonic()
        with self._lock:
            entry = self._store.get(key)
            if entry is None:
                return None
            expires_at, value = entry
            if expires_at <= now:
                self._store.pop(key, None)
                return None
            return value

    def set(self, key: str, value: Any, ttl: int | None = None) -> Any:
        ttl_seconds = self._default_ttl if ttl is None else ttl
        expires_at = time.monotonic() + max(0, ttl_seconds)
        with self._lock:
            self._store[key] = (expires_at, value)
        return value

    def invalidate(self, key: str) -> None:
        with self._lock:
            self._store.pop(key, None)

    def invalidate_prefix(self, prefix: str) -> None:
        with self._lock:
            keys = [k for k in self._store if k.startswith(prefix)]
            for k in keys:
                self._store.pop(k, None)

    def clear(self) -> None:
        with self._lock:
            self._store.clear()


app_cache = TTLCache(default_ttl=45)

WIDGET_CATALOG_KEY = "widget:active_catalog"
PUBLIC_STATS_KEY = "public:network_stats"


def invalidate_widget_cache() -> None:
    """Bust cached widget catalog and public stats after profile or billing updates."""
    app_cache.invalidate(WIDGET_CATALOG_KEY)
    app_cache.invalidate(PUBLIC_STATS_KEY)
    app_cache.invalidate_prefix("widget:")
