#!/usr/bin/python3
"""Alfred Script Filter client for the Alpha Stream Index Converter API (Python 3.9+)."""

import json
import math
import os
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit


CONVERTER_PATH = "/api/v1/market/converter"
LEG_KINDS = ("future", "reference", "etf")
ALIASES = {
    "MNQ": "NQ",
    "MES": "ES",
    "MGC": "GC",
    "SIL": "SI",
    "NQ1!": "NQ",
    "ES1!": "ES",
    "GC1!": "GC",
    "SI1!": "SI",
}
PRICE = re.compile(r"\+?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]*)?|\+?\.[0-9]+")
DISPLAY = re.compile(r"[0-9]+(?:\.[0-9]+)?")
WARNINGS = {
    "stale": "Model data is stale",
    "extrapolated": "Outside the fitted sample",
    "low_sample": "Low calibration sample count",
    "degraded": "Model is degraded",
}
DOMAIN_ERRORS = {
    "outside_model_range": ("Price outside model range", "Use a price within 50% of the latest model sample."),
    "invalid_model": ("Model unavailable", "No usable calibration model is available for this group."),
    "nonpositive_result": ("Converted price is not positive", "Enter a higher input price."),
    "invalid_input": ("Invalid price", "Enter a finite price greater than zero."),
    "unsupported_symbol": ("Unsupported symbol", "This symbol is not supported by Alpha Stream."),
    "invalid_group": ("Unsupported symbol", "This group is not supported by Alpha Stream."),
    "invalid_leg": ("Invalid symbol leg", "The requested conversion leg is not valid."),
}


class ConversionError(Exception):
    def __init__(self, title, message):
        super().__init__(message)
        self.title = title


def message_item(title, subtitle, icon="icon.png"):
    return {"skipknowledge": True, "strictmods": True, "iconresize": "fit",
            "items": [{"title": title, "subtitle": subtitle, "valid": False,
                       "icon": {"path": icon}}]}


def normalize_symbol(value):
    symbol = value.upper().lstrip("/$")
    return ALIASES.get(symbol, symbol)


def parse_query(source, query, groups):
    source = normalize_symbol(source)
    match = next(((g, leg) for g, legs in groups.items()
                  for leg in LEG_KINDS if legs[leg] == source), None)
    if match is None:
        raise ConversionError("Unknown symbol", "Use a symbol keyword from Index Converter.")
    group, from_leg = match
    ordered = [groups[group][leg] for leg in LEG_KINDS]
    targets = [symbol for symbol in ordered if symbol != source]
    parts = query.strip().split()
    if not parts:
        return group, from_leg, source, None, "", targets
    if len(parts) == 2:
        target = normalize_symbol(parts.pop(0))
        if target not in ordered:
            raise ConversionError("Invalid target", "Choose a target in the same conversion group.")
        targets = [target]
    if len(parts) != 1 or not PRICE.fullmatch(parts[0]):
        raise ConversionError("Invalid price", "Enter a positive price, optionally preceded by a target symbol.")
    label = parts[0].replace(",", "").lstrip("+")
    value = float(label)
    if not math.isfinite(value) or value <= 0:
        raise ConversionError("Invalid price", "Enter a finite price greater than zero.")
    if "." in label:
        label = label.rstrip("0").rstrip(".")
    if label.startswith("."):
        label = "0" + label
    return group, from_leg, source, value, label, targets


def converter_url(environment):
    base = environment.get("ALPHA_STREAM_BASE_URL", "").strip()
    try:
        parsed = urlsplit(base)
        port = parsed.port
        valid = (parsed.scheme in ("http", "https") and bool(parsed.hostname) and port != 0
                 and not parsed.query and not parsed.fragment
                 and parsed.username is None and parsed.password is None
                 and not any(char.isspace() or ord(char) < 32 or ord(char) == 127 for char in base))
    except ValueError:
        valid = False
    if not valid:
        raise ConversionError("Configure Index Converter",
                              "Set ALPHA_STREAM_BASE_URL to the Alpha Stream HTTP(S) base URL in Configure Workflow…")
    return base.rstrip("/") + CONVERTER_PATH


def api_token(environment):
    token = environment.get("ALPHA_STREAM_API_TOKEN", "").strip()
    if not token or any(char.isspace() or ord(char) < 32 or ord(char) == 127 for char in token):
        raise ConversionError("Configure Alpha Stream API token",
                              "Set ALPHA_STREAM_API_TOKEN in Configure Workflow…")
    return token


def curl_quote(value):
    return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'


def post_conversion(payload, token, endpoint):
    # Feed headers over stdin so the Bearer token never appears in the curl command line.
    config = "\n".join("header = " + curl_quote(header) for header in [
        "Content-Type: application/json",
        "Authorization: Bearer " + token,
    ]) + "\n"
    try:
        response = subprocess.run(
            ["/usr/bin/curl", "--disable", "--silent", "--show-error", "--globoff", "--connect-timeout", "3",
             "--max-time", "8", "--config", "-", "--data", json.dumps(payload, allow_nan=False),
             "--write-out", "\n%{http_code}", "--url", endpoint],
            input=config, capture_output=True, text=True, timeout=10,
        )
    except subprocess.TimeoutExpired:
        raise ConversionError("Request timed out", "Try the conversion again.") from None
    except OSError:
        raise ConversionError("Cannot reach Alpha Stream", "Check that Alpha Stream is running and reachable.") from None
    if response.returncode == 28:
        raise ConversionError("Request timed out", "Try the conversion again.")
    if response.returncode:
        raise ConversionError("Cannot reach Alpha Stream", "Check that Alpha Stream is running and reachable.")
    body, _, status = response.stdout.rpartition("\n")
    try:
        data = json.loads(body)
    except ValueError:
        data = None
    if status in ("401", "403"):
        raise ConversionError("Access denied", "Check ALPHA_STREAM_API_TOKEN in Configure Workflow…")
    if status == "404":
        raise ConversionError("Converter endpoint not found", "Check ALPHA_STREAM_BASE_URL in Configure Workflow…")
    if status == "429":
        raise ConversionError("Too many requests", "Wait a moment, then try again.")
    if status == "400" and isinstance(data, dict) and data.get("ok") is False:
        title, fallback = DOMAIN_ERRORS.get(data.get("error"), ("Conversion rejected", "The conversion could not be completed."))
        detail = data.get("message")
        subtitle = " ".join(detail.split()) if isinstance(detail, str) and detail.strip() else fallback
        raise ConversionError(title, subtitle)
    if status == "503":
        raise ConversionError("Conversion service unavailable", "Alpha Stream's index converter service is unavailable. Try again later.")
    if status.startswith("5"):
        raise ConversionError("Conversion service unavailable", "Try again later.")
    if status != "200" or not isinstance(data, dict):
        raise ConversionError("Unexpected API response", "The conversion could not be completed. Try again later.")
    return data


def format_price(value, places, invalid):
    try:
        numeric = type(value) in (float, int) and math.isfinite(value) and value > 0
        display = f"{value:.{places}f}" if numeric else ""
    except (OverflowError, ValueError):
        raise invalid from None
    if not numeric or not DISPLAY.fullmatch(display) or float(display) <= 0:
        raise invalid
    return display


def render_results(data, group, from_leg, source, label, targets, group_legs, decimals, icons):
    invalid = ConversionError("Unexpected API response", "The service returned incomplete or invalid conversion results.")
    if (not isinstance(data, dict) or data.get("ok") is not True
            or data.get("group") != group or data.get("from") != from_leg
            or not isinstance(data.get("legs"), dict)):
        raise invalid
    legs = data["legs"]
    by_symbol = {}
    for leg in LEG_KINDS:
        symbol = group_legs[leg]
        by_symbol[symbol] = format_price(legs.get(leg), decimals[symbol], invalid)
    warnings = data.get("warnings", [])
    if not isinstance(warnings, list) or any(not isinstance(w, str) for w in warnings):
        raise invalid
    notes = [WARNINGS.get(w, "API warning: " + w.replace("_", " ")) for w in dict.fromkeys(warnings)]
    suffix = " · " + "; ".join(notes) if notes else ""
    return {"skipknowledge": True, "strictmods": True, "iconresize": "fit", "items": [{
        "title": symbol + " " + by_symbol[symbol],
        "subtitle": "Copy value" + suffix,
        "arg": by_symbol[symbol],
        "valid": True,
        "icon": {"path": icons.get(symbol, "icon.png")},
        "mods": {"cmd": {"arg": label + " " + source + " = " + by_symbol[symbol] + " " + symbol,
                         "subtitle": "Copy full conversion line" + suffix}},
    } for symbol in targets]}


def convert(source, query, registry, environment, request=None):
    try:
        group, from_leg, source, value, label, targets = parse_query(source, query, registry["groups"])
        if value is None:
            return message_item("Convert " + source + " to " + " and ".join(targets),
                                "Enter a price; optionally put a target before it.",
                                registry["icons"].get(source, "icon.png"))
        endpoint = converter_url(environment)
        token = api_token(environment)
        data = (request or post_conversion)({"group": group, "from": from_leg, "value": value}, token, endpoint)
        return render_results(data, group, from_leg, source, label, targets,
                              registry["groups"][group], registry["decimals"], registry["icons"])
    except ConversionError as error:
        return message_item(error.title, str(error))


def main():
    try:
        registry = json.loads(Path(__file__).with_name("symbols.json").read_text())
        result = convert(sys.argv[1] if len(sys.argv) > 1 else "", " ".join(sys.argv[2:]), registry, os.environ)
    except (OSError, ValueError, KeyError, TypeError):
        result = message_item("Workflow configuration is invalid", "Reinstall Index Converter and check its configuration.")
    print(json.dumps(result, ensure_ascii=False, allow_nan=False))


if __name__ == "__main__":
    main()
