"""Priority-first and fair-rotation widget selection algorithm."""

from __future__ import annotations

import random
from datetime import datetime, timedelta
from typing import Any

from sounder.models import utcnow


def _weighted_choice(items: list[dict[str, Any]], weights: list[float], rng: random.Random) -> int:
    total = sum(weights)
    if total <= 0:
        return rng.randrange(len(items))
    pick = rng.uniform(0.0, total)
    cumulative = 0.0
    for idx, weight in enumerate(weights):
        cumulative += weight
        if pick <= cumulative:
            return idx
    return len(items) - 1


def select_widget_startups(
    catalog: list[dict[str, Any]],
    *,
    source_startup_id: int | None = None,
    source_owner_id: int | None = None,
    limit: int = 5,
    rng: random.Random | None = None,
    now: datetime | None = None,
) -> list[dict[str, Any]]:
    """Select peer startups for a widget feed.

    Rules:
    1. Self-exclusion: ALWAYS exclude source_startup_id so hosts never promote themselves.
    2. Same-account loop prevention: Exclude other startups owned by source_owner_id
       whenever third-party startups exist in the active catalog.
    3. Active only: status == 'active'.
    4. Slot 1 (Priority-first): weighted pick from active Priority subscribers
       (balanced fairly across multiple $19/mo subscribers). Falls back to free pool.
    5. Slots 2..N: weighted blend giving Priority startups a 4x boost while free
       startups rotate fairly, with a modest 1.5x reciprocity bump for hosts seen
       active within the last 7 days.
    """
    generator = rng or random.Random()
    current_time = now or utcnow()
    reciprocity_cutoff = current_time - timedelta(days=7)

    third_party: list[dict[str, Any]] = []
    same_owner_siblings: list[dict[str, Any]] = []

    for item in catalog:
        if item.get("status") != "active":
            continue
        if source_startup_id is not None and item.get("id") == source_startup_id:
            continue
        expires_at = item.get("priority_expires_at")
        is_priority = (
            item.get("priority_tier") == "priority"
            and (expires_at is None or expires_at > current_time)
        )
        enriched = dict(item)
        enriched["is_priority"] = is_priority

        if source_owner_id is not None and item.get("owner_id") == source_owner_id:
            same_owner_siblings.append(enriched)
        else:
            third_party.append(enriched)

    eligible = third_party if third_party else same_owner_siblings
    if not eligible or limit <= 0:
        return []

    selected: list[dict[str, Any]] = []
    remaining = list(eligible)

    # Slot 1: Priority-first if any active Priority subscriber is available
    priority_indices = [i for i, s in enumerate(remaining) if s["is_priority"]]
    if priority_indices:
        priority_items = [remaining[i] for i in priority_indices]
        priority_weights = [max(1.0, float(s.get("priority_weight") or 4)) for s in priority_items]
        chosen_local = _weighted_choice(priority_items, priority_weights, generator)
        chosen_global = priority_indices[chosen_local]
        selected.append(remaining.pop(chosen_global))

    # Slots 2..N (or Slot 1..N when no Priority subscribers exist)
    while remaining and len(selected) < limit:
        weights: list[float] = []
        for s in remaining:
            if s["is_priority"]:
                w = max(4.0, float(s.get("priority_weight") or 4))
            else:
                w = 1.0
                last_seen = s.get("last_seen_at")
                if last_seen is not None and last_seen >= reciprocity_cutoff:
                    w *= 1.5
            weights.append(w)
        idx = _weighted_choice(remaining, weights, generator)
        selected.append(remaining.pop(idx))

    return selected
