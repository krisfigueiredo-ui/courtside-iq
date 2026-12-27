"""Which side of the posted line the model's own projection is on.

The archived pick comes from a simulation centred on a blend of the projection and the market
line. When the fitted weight on the model is small the pick is mostly the market (at zero it is
simulation noise), so the picks page shows the projection against the line instead, and grades it
separately from the archived picks.
"""
from __future__ import annotations

import pandas as pd


def value_of(market: str, predicted_value: float | None, model_only_mean: float | None) -> float | None:
    """The projection before it is blended with the line. Props archive both; games archive the raw one."""
    v = model_only_mean if market.startswith("prop_") else predicted_value
    return None if v is None or pd.isna(v) else float(v)


def side(market: str, selection: str, line: float | None, value: float | None) -> dict | None:
    """Side, line and gap (always positive, in points) of the projection; None when it is on the line."""
    if value is None:
        return None
    if market == "moneyline":  # value is the projected home margin
        return None if value == 0 else dict(selection="home" if value > 0 else "away", line=None, gap=round(abs(value), 2))
    if line is None or pd.isna(line):
        return None
    if market == "spread":
        home_line = line if selection == "home" else -line
        gap = value + home_line
        sel, out_line = ("home", home_line) if gap > 0 else ("away", -home_line)
    else:
        gap = value - line
        sel, out_line = ("over", line) if gap > 0 else ("under", line)
    return None if abs(gap) < 1e-9 else dict(selection=sel, line=float(out_line), gap=round(abs(gap), 2))


def grade(market: str, s: dict, actual: float) -> str:
    """Result of the projection's side. `actual` is the home margin for sides, else the total or stat."""
    if market in ("moneyline", "spread"):
        edge = (actual if s["selection"] == "home" else -actual) + (s["line"] or 0.0)
    else:
        edge = (actual - s["line"]) * (1 if s["selection"] == "over" else -1)
    return "push" if abs(edge) < 1e-9 else "win" if edge > 0 else "loss"
