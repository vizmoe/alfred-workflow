#!/usr/bin/python3
"""Alfred Script Filter client for the Index Converter API (Python 3.9+)."""

import json
import math
import os
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit


PRICE = re.compile(r"\+?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]*)?|\+?\.[0-9]+")
DISPLAY = re.compile(r"[0-9]+(?:\.[0-9]+)?")
WARNINGS = {
    "stale": "Model data is stale",
    "refresh_missing": "Latest model refresh is missing",
    "extrapolated": "Outside the fitted sample",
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
    symbol = value.upper().lstrip("/")
    return {"MNQ": "NQ", "MES": "ES"}.get(symbol, symbol)


def parse_query(source, query, groups):
    source = normalize_symbol(source)
    group = next((g for g, symbols in groups.items() if source in symbols), None)
    if group is None:
        raise ConversionError("Unknown symbol", "Use a symbol keyword from Index Converter.")
    parts = query.strip().split()
    targets = [symbol for symbol in groups[group] if symbol != source]
    if not parts:
        return group, source, None, "", targets
    if len(parts) == 2:
        target = normalize_symbol(parts.pop(0))
        if target not in groups[group]:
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
    return group, source, value, label, targets


def api_url(environment):
    endpoint = environment.get("API_URL", "").strip()
    try:
        parsed = urlsplit(endpoint)
        valid = (parsed.scheme in ("http", "https") and parsed.hostname and parsed.port != 0
                 and not any(char.isspace() or ord(char) < 32 or ord(char) == 127 for char in endpoint))
    except ValueError:
        valid = False
    if not valid:
        raise ConversionError("Configure Index Converter",
                              "Set API_URL to a full HTTP(S) URL in Configure Workflow…")
    return endpoint


def access_credentials(environment):
    credentials = {key: environment.get(key, "").strip() for key in ("CLIENT_ID", "CLIENT_SECRET")}
    if any(not value or any(ord(char) < 32 or ord(char) == 127 for char in value)
           for value in credentials.values()):
        raise ConversionError("Configure Cloudflare Access",
                              "Set CLIENT_ID and CLIENT_SECRET in Configure Workflow…")
    return credentials


def curl_quote(value):
    return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'


def post_conversion(payload, credentials, endpoint):
    # Feed headers over stdin so credentials never appear in the curl command line.
    config = "\n".join("header = " + curl_quote(header) for header in [
        "Content-Type: application/json",
        "CF-Access-Client-Id: " + credentials["CLIENT_ID"],
        "CF-Access-Client-Secret: " + credentials["CLIENT_SECRET"],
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
        raise ConversionError("Cannot reach Index Converter", "Check your internet connection and try again.") from None
    if response.returncode == 28:
        raise ConversionError("Request timed out", "Try the conversion again.")
    if response.returncode:
        raise ConversionError("Cannot reach Index Converter", "Check your internet connection and try again.")
    body, _, status = response.stdout.rpartition("\n")
    try:
        data = json.loads(body)
    except ValueError:
        data = None
    if status in ("401", "403"):
        raise ConversionError("Access denied", "Check the Access credentials in Configure Workflow…")
    if status == "429":
        raise ConversionError("Too many requests", "Wait a moment, then try again.")
    error = data.get("error", {}) if isinstance(data, dict) else {}
    code = error.get("code") if isinstance(error, dict) else None
    if status == "422" and code == "outside_model_range":
        raise ConversionError("Price outside model range", "Use a price within 50% of the latest model sample.")
    if status == "503":
        raise ConversionError("Model unavailable", "No usable model is available for this group. Try again after the next model update.")
    if status.startswith("5"):
        raise ConversionError("Conversion service unavailable", "Try again later.")
    if status != "200" or not isinstance(data, dict):
        raise ConversionError("Unexpected API response", "The conversion could not be completed. Try again later.")
    return data


def render_results(data, source, label, targets, symbols, icons):
    invalid = ConversionError("Unexpected API response", "The service returned incomplete or invalid conversion results.")
    if not isinstance(data, dict) or not isinstance(data.get("results"), list):
        raise invalid
    rows = data["results"]
    by_symbol = {}
    for row in rows:
        if not isinstance(row, dict):
            raise invalid
        symbol, value, display = row.get("symbol"), row.get("value"), row.get("display")
        try:
            numeric = type(value) in (float, int) and math.isfinite(value) and value > 0
        except OverflowError:
            numeric = False
        if (not isinstance(symbol, str) or symbol not in symbols or symbol in by_symbol
                or not numeric
                or not isinstance(display, str) or not DISPLAY.fullmatch(display)
                or not math.isclose(float(display), value, rel_tol=1e-12, abs_tol=1e-9)):
            raise invalid
        by_symbol[symbol] = display
    if set(by_symbol) != set(symbols):
        raise invalid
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
        group, source, value, label, targets = parse_query(source, query, registry["groups"])
        if value is None:
            return message_item("Convert " + source + " to " + " and ".join(targets),
                                "Enter a price; optionally put a target before it.",
                                registry["icons"].get(source, "icon.png"))
        endpoint = api_url(environment)
        credentials = access_credentials(environment)
        data = (request or post_conversion)({"group": group, "from": source, "value": value}, credentials, endpoint)
        return render_results(data, source, label, targets, registry["groups"][group], registry["icons"])
    except ConversionError as error:
        return message_item(error.title, str(error))


def main():
    try:
        registry = json.loads(Path(__file__).with_name("symbols.json").read_text())
        result = convert(sys.argv[1] if len(sys.argv) > 1 else "", " ".join(sys.argv[2:]), registry, os.environ)
    except (OSError, ValueError, KeyError):
        result = message_item("Workflow configuration is invalid", "Reinstall Index Converter and check its configuration.")
    print(json.dumps(result, ensure_ascii=False, allow_nan=False))


if __name__ == "__main__":
    main()
