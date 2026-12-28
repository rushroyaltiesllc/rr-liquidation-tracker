#!/usr/bin/env python3
"""
Rush Royalties LLC — Central PA Wholesale Liquidation Supplier Finder
=====================================================================
Queries the official Google Places API (New) Text Search endpoint across
Central PA towns, deduplicates results by Place ID, builds Google Maps
universal directions URLs, and exports `central_pa_liquidation_suppliers.csv`
for import into the RR Liquidation Tracker PWA.

Setup:
  pip install python-dotenv requests
  # Add GOOGLE_PLACES_API_KEY=your_key to .env

Run:
  python3 liquidation_finder.py
"""

from __future__ import annotations

import argparse
import csv
import os
import sys
import time
from pathlib import Path
from typing import Dict, List, Set
from urllib.parse import quote_plus

import requests
from dotenv import load_dotenv

# =============================================================================
# CONFIGURATION
# =============================================================================

TEXT_SEARCH_URL = "https://places.googleapis.com/v1/places:searchText"
DEFAULT_OUTPUT_CSV = "central_pa_liquidation_suppliers.csv"

SEARCH_TERMS: List[str] = [
    "wholesale liquidation pallets",
    "closeout warehouse",
    "liquidation auction house",
    "surplus pallet supplier",
    "general merchandise liquidator",
]

LOCATIONS: List[str] = [
    "Harrisburg, PA",
    "Lancaster, PA",
    "Lebanon, PA",
    "York, PA",
    "Carlisle, PA",
    "Mechanicsburg, PA",
    "Reading, PA",
    "Manheim, PA",
]

FIELD_MASK = ",".join(
    [
        "places.id",
        "places.displayName",
        "places.formattedAddress",
        "places.nationalPhoneNumber",
        "places.websiteUri",
        "places.rating",
        "places.businessStatus",
        "nextPageToken",
    ]
)

CSV_COLUMNS = [
    "name",
    "address",
    "phone",
    "website",
    "rating",
    "directions_url",
]

DEFAULT_MAX_PAGES = 1  # 1 page = up to 20 results per query (Google max is 3)
REQUEST_DELAY_SECONDS = 0.25
PAGE_TOKEN_DELAY_SECONDS = 0.50
REQUEST_TIMEOUT_SECONDS = 20


# =============================================================================
# HELPERS
# =============================================================================


def load_api_key() -> str:
    """Load GOOGLE_PLACES_API_KEY from .env (local folder first, then parent)."""
    script_dir = Path(__file__).resolve().parent
    load_dotenv(dotenv_path=script_dir / ".env", override=False)
    if not os.getenv("GOOGLE_PLACES_API_KEY"):
        parent_env = script_dir.parent / ".env"
        if parent_env.is_file():
            load_dotenv(dotenv_path=parent_env, override=False)

    api_key = (os.getenv("GOOGLE_PLACES_API_KEY") or "").strip()
    if not api_key:
        print(
            "ERROR: GOOGLE_PLACES_API_KEY is not set.\n"
            "Add it to a .env file in this folder:\n"
            "  GOOGLE_PLACES_API_KEY=your_api_key_here",
            file=sys.stderr,
        )
        sys.exit(1)
    return api_key


def build_directions_url(name: str, address: str, place_id: str) -> str:
    """Build a universal Google Maps directions URL."""
    destination = address.strip() or name.strip()
    encoded_dest = quote_plus(destination)
    url = f"https://www.google.com/maps/dir/?api=1&destination={encoded_dest}"
    if place_id:
        url += f"&destination_place_id={quote_plus(place_id)}"
    return url


def fetch_text_search_page(
    session: requests.Session,
    api_key: str,
    query: str,
    page_token: str | None = None,
) -> Dict:
    """Send one Text Search (New) request to Google Places API."""
    headers = {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": api_key,
        "X-Goog-FieldMask": FIELD_MASK,
    }
    payload: Dict = {
        "textQuery": query,
        "languageCode": "en",
        "regionCode": "US",
        "pageSize": 20,
    }
    if page_token:
        payload["pageToken"] = page_token

    response = session.post(
        TEXT_SEARCH_URL,
        headers=headers,
        json=payload,
        timeout=REQUEST_TIMEOUT_SECONDS,
    )
    if response.status_code != 200:
        raise RuntimeError(f"HTTP {response.status_code}: {response.text[:300]}")
    return response.json()


def is_pennsylvania_address(address: str) -> bool:
    """Basic check to keep results within Pennsylvania."""
    if not address:
        return False
    upper = f" {address.upper()} "
    return ", PA " in upper or ", PA," in upper or " PENNSYLVANIA" in upper


def extract_record(place: Dict) -> Dict[str, str]:
    """Convert a Google Places API result into a CSV row dict."""
    place_id = str(place.get("id") or "").strip()
    display_name = place.get("displayName") or {}
    name = str(display_name.get("text") or "").strip()
    address = str(place.get("formattedAddress") or "").strip()
    phone = str(place.get("nationalPhoneNumber") or "").strip()
    website = str(place.get("websiteUri") or "").strip()
    rating_val = place.get("rating")
    rating = f"{float(rating_val):.1f}" if isinstance(rating_val, (int, float)) else ""

    return {
        "name": name,
        "address": address,
        "phone": phone,
        "website": website,
        "rating": rating,
        "directions_url": build_directions_url(name, address, place_id),
    }


def export_csv(records: List[Dict[str, str]], output_path: Path) -> None:
    """Write deduplicated supplier records to CSV."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with output_path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=CSV_COLUMNS)
        writer.writeheader()
        for row in records:
            writer.writerow(row)


# =============================================================================
# MAIN
# =============================================================================


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Find Central PA wholesale liquidation suppliers via Google Places API (New)."
    )
    parser.add_argument(
        "--output",
        default=DEFAULT_OUTPUT_CSV,
        help=f"Output CSV filename (default: {DEFAULT_OUTPUT_CSV})",
    )
    parser.add_argument(
        "--max-pages",
        type=int,
        default=DEFAULT_MAX_PAGES,
        choices=[1, 2, 3],
        help="Max pages per search query (1-3, default: 1).",
    )
    parser.add_argument(
        "--include-out-of-state",
        action="store_true",
        help="Include results whose formatted address is outside PA.",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    api_key = load_api_key()
    output_path = Path(args.output)
    if not output_path.is_absolute():
        output_path = Path(__file__).resolve().parent / output_path

    seen_place_ids: Set[str] = set()
    records: List[Dict[str, str]] = []
    total_queries = len(SEARCH_TERMS) * len(LOCATIONS)
    query_num = 0
    errors = 0

    print(
        f"Searching {len(SEARCH_TERMS)} terms across {len(LOCATIONS)} Central PA locations "
        f"({total_queries} base queries, up to {args.max_pages} page(s) each)..."
    )

    with requests.Session() as session:
        for location in LOCATIONS:
            for term in SEARCH_TERMS:
                query_num += 1
                query = f"{term} in {location}"
                print(f"[{query_num}/{total_queries}] {query}")

                page_token: str | None = None
                for page in range(args.max_pages):
                    try:
                        data = fetch_text_search_page(
                            session=session,
                            api_key=api_key,
                            query=query,
                            page_token=page_token,
                        )
                    except (requests.RequestException, RuntimeError) as exc:
                        errors += 1
                        print(f"  ! Error on page {page + 1}: {exc}", file=sys.stderr)
                        break

                    places = data.get("places") or []
                    added_this_page = 0

                    for place in places:
                        place_id = str(place.get("id") or "").strip()
                        if not place_id or place_id in seen_place_ids:
                            continue

                        if place.get("businessStatus") == "CLOSED_PERMANENTLY":
                            continue

                        record = extract_record(place)
                        if not record["name"] or not record["address"]:
                            continue

                        if not args.include_out_of_state and not is_pennsylvania_address(record["address"]):
                            continue

                        seen_place_ids.add(place_id)
                        records.append(record)
                        added_this_page += 1

                    print(f"  Page {page + 1}: {len(places)} returned, {added_this_page} new unique")

                    page_token = data.get("nextPageToken")
                    if not page_token or page + 1 >= args.max_pages:
                        break
                    time.sleep(PAGE_TOKEN_DELAY_SECONDS)

                time.sleep(REQUEST_DELAY_SECONDS)

    records.sort(key=lambda r: r["name"].lower())
    export_csv(records, output_path)

    print(
        f"\nDone! Saved {len(records)} unique supplier(s) to {output_path}"
        + (f" ({errors} query error(s))" if errors else "")
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
