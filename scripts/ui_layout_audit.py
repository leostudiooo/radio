#!/usr/bin/env python3
"""Mobile layout audit for the radio SPA.

Runs the complete UI against deterministic Supabase mocks at 393x852 CSS pixels.
The audit records hard failures (page overflow and viewport escape) separately from
heuristic candidates (overlap, clipping, flex shrink, and small touch targets).
"""

from __future__ import annotations

import argparse
import base64
import html
import json
import re
import shutil
import sys
import time
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import BrowserContext, Page, Route, sync_playwright


VIEWPORT = {"width": 393, "height": 852}
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
PROJECT_REF = "twnhisnfbulieuyeyvyn"
AUTH_STORAGE_KEY = f"sb-{PROJECT_REF}-auth-token"
USER_ID = "11111111-1111-4111-8111-111111111111"
QSO_ID = "22222222-2222-4222-8222-222222222222"
EQUIPMENT_ID = "33333333-3333-4333-8333-333333333333"

PROFILE = {
    "id": USER_ID,
    "callsign": "BA4VUN",
    "grid_square": "PM01",
    "qth": "Shanghai, China",
    "role": "admin",
    "created_at": "2024-01-15T08:00:00Z",
}

USER = {
    "id": USER_ID,
    "aud": "authenticated",
    "role": "authenticated",
    "email": "ba4vun+mobile-layout@example.com",
    "email_confirmed_at": "2024-01-15T08:00:00Z",
    "created_at": "2024-01-15T08:00:00Z",
    "updated_at": "2026-07-20T10:00:00Z",
    "app_metadata": {"provider": "email", "providers": ["email"]},
    "user_metadata": {},
}

QSO = {
    "id": QSO_ID,
    "profile_id": USER_ID,
    "callsign": "JA1ABC/P",
    "time_on": "2026-07-20T10:34:00Z",
    "time_off": "2026-07-20T10:42:00Z",
    "band": "20m",
    "freq": 14.074,
    "mode": "FT8",
    "submode": None,
    "rst_sent": "-08",
    "rst_rcvd": "-12",
    "tx_pwr": 20,
    "name": "Taro Yamada",
    "qth": "Yokohama, Kanagawa, Japan",
    "grid_square": "PM95TP",
    "comment": "Portable contact with a deliberately long note for mobile layout coverage.",
    "dxcc": 339,
    "country": "Japan",
    "cq_zone": 25,
    "itu_zone": 45,
    "cont": "AS",
    "qsl_sent": "Y",
    "qsl_sent_via": "E",
    "qsl_rcvd": "R",
    "qsl_rcvd_via": "E",
    "lotw_qsl_sent": "Y",
    "lotw_qsl_rcvd": "Y",
    "eqsl_qsl_sent": "N",
    "eqsl_qsl_rcvd": "N",
    "prop_mode": None,
    "sat_name": None,
    "ant_az": 71,
    "ant_el": None,
    "distance": 1764,
    "operator": "BA4VUN",
    "is_eyeball": False,
    "latitude": 35.4437,
    "longitude": 139.638,
    "verified_at": None,
    "created_at": "2026-07-20T10:45:00Z",
    "updated_at": "2026-07-20T10:45:00Z",
}

QSOS = [
    QSO,
    {
        **QSO,
        "id": "22222222-2222-4222-8222-222222222223",
        "callsign": "VK9LONGCALL/PORTABLE",
        "time_on": "2026-07-18T23:59:00Z",
        "band": "40m",
        "freq": 7.074,
        "mode": "SSB",
        "rst_sent": "59+10",
        "rst_rcvd": "59",
        "country": "Australia",
        "grid_square": "QF56OC",
        "verified_at": "2026-07-19T01:03:00Z",
    },
    {
        **QSO,
        "id": "22222222-2222-4222-8222-222222222224",
        "callsign": "W1AW",
        "time_on": "2026-07-15T02:15:00Z",
        "band": "15m",
        "freq": 21.074,
        "mode": "CW",
        "rst_sent": "599",
        "rst_rcvd": "579",
        "country": "United States of America",
        "grid_square": "FN31PR",
    },
]

EQUIPMENT = [
    {
        "id": EQUIPMENT_ID,
        "profile_id": USER_ID,
        "name": "Icom IC-7300 Main Station Transceiver",
        "type": "radio",
        "manufacturer": "Icom",
        "model": "IC-7300",
        "serial_number": "02012345",
        "description": "Primary HF transceiver used at the home station.",
        "is_active": True,
        "created_at": "2024-01-16T08:00:00Z",
    },
    {
        "id": "33333333-3333-4333-8333-333333333334",
        "profile_id": USER_ID,
        "name": "Portable linked dipole antenna",
        "type": "antenna",
        "manufacturer": "Homebrew",
        "model": "40/20/10m linked dipole",
        "serial_number": None,
        "description": "Portable field antenna with a long descriptive model name.",
        "is_active": True,
        "created_at": "2024-02-01T08:00:00Z",
    },
]

QSL_CARDS = [
    {
        "id": "44444444-4444-4444-8444-444444444441",
        "qso_id": QSO_ID,
        "method": "paper",
        "sent_status": "sent",
        "received_status": "pending",
        "sent_date": "2026-07-21",
        "received_date": None,
        "sent_via": "bureau",
        "received_via": None,
        "notes": "Card sent through the national bureau; awaiting a reply from the operator.",
        "created_at": "2026-07-21T08:00:00Z",
        "updated_at": "2026-07-21T08:00:00Z",
        "qso": {key: QSO[key] for key in ("id", "callsign", "time_on", "band", "mode", "verified_at")},
    },
    {
        "id": "44444444-4444-4444-8444-444444444442",
        "qso_id": QSOS[1]["id"],
        "method": "lotw",
        "sent_status": "confirmed",
        "received_status": "confirmed",
        "sent_date": "2026-07-19",
        "received_date": "2026-07-20",
        "sent_via": "electronic",
        "received_via": "electronic",
        "notes": "Matched automatically in Logbook of The World.",
        "created_at": "2026-07-19T08:00:00Z",
        "updated_at": "2026-07-20T08:00:00Z",
        "qso": {key: QSOS[1][key] for key in ("id", "callsign", "time_on", "band", "mode", "verified_at")},
    },
]

PUBLIC_QSO = {
    key: QSO[key]
    for key in ("id", "callsign", "time_on", "band", "mode", "rst_sent", "rst_rcvd", "verified_at")
}


def jwt(payload: dict[str, Any]) -> str:
    def encode(value: dict[str, Any]) -> str:
        raw = json.dumps(value, separators=(",", ":")).encode()
        return base64.urlsafe_b64encode(raw).decode().rstrip("=")

    return f"{encode({'alg': 'none', 'typ': 'JWT'})}.{encode(payload)}.audit"


ACCESS_TOKEN = jwt(
    {
        "aud": "authenticated",
        "exp": 4102444800,
        "iat": 1700000000,
        "sub": USER_ID,
        "email": USER["email"],
        "role": "authenticated",
    }
)
SESSION = {
    "access_token": ACCESS_TOKEN,
    "refresh_token": "mobile-layout-audit-refresh-token",
    "expires_in": 3600,
    "expires_at": 4102444800,
    "token_type": "bearer",
    "user": USER,
}


def json_response(route: Route, data: Any, status: int = 200, count: int | None = None) -> None:
    headers = {"content-type": "application/json; charset=utf-8"}
    if count is not None:
        headers["content-range"] = f"0-{max(0, count - 1)}/{count}"
    route.fulfill(status=status, headers=headers, body=json.dumps(data))


def wants_object(route: Route) -> bool:
    accept = route.request.headers.get("accept", "")
    return "application/vnd.pgrst.object+json" in accept


def mock_supabase(route: Route) -> None:
    request = route.request
    parsed = urlparse(request.url)
    path = parsed.path
    query = parse_qs(parsed.query)

    if f"{PROJECT_REF}.supabase.co" not in parsed.netloc:
        route.continue_()
        return

    if path.startswith("/auth/v1/token"):
        json_response(route, SESSION)
        return
    if path == "/auth/v1/user":
        json_response(route, USER)
        return
    if path.startswith("/auth/v1/logout"):
        route.fulfill(status=204, body="")
        return
    if "passkey" in path:
        json_response(
            route,
            {
                "data": [
                    {
                        "id": "55555555-5555-4555-8555-555555555555",
                        "friendly_name": "MacBook Touch ID",
                        "created_at": "2026-06-10T08:00:00Z",
                        "last_used_at": "2026-07-30T09:15:00Z",
                    }
                ]
            },
        )
        return

    if path.endswith("/rest/v1/profiles"):
        data = PROFILE if wants_object(route) else [PROFILE]
        json_response(route, data)
        return
    if path.endswith("/rest/v1/qsos"):
        rows = QSOS
        if "id" in query:
            rows = [QSO] if query["id"][0].endswith(QSO_ID) else []
        data: Any = (rows[0] if rows else None) if wants_object(route) else rows
        json_response(route, data, count=len(rows))
        return
    if path.endswith("/rest/v1/equipment"):
        rows = EQUIPMENT
        if "id" in query:
            rows = [EQUIPMENT[0]] if query["id"][0].endswith(EQUIPMENT_ID) else []
        data = (rows[0] if rows else None) if wants_object(route) else rows
        json_response(route, data)
        return
    if path.endswith("/rest/v1/qsl_cards"):
        data = QSL_CARDS[0] if wants_object(route) else QSL_CARDS
        json_response(route, data, count=len(QSL_CARDS))
        return
    if path.endswith("/rest/v1/rpc/get_admin_qso_verification_code"):
        json_response(route, "0123ABCD")
        return
    if path.endswith("/rest/v1/rpc/issue_qso_verification_code"):
        json_response(route, "0123ABCD")
        return
    if path.endswith("/rest/v1/rpc/get_qso_by_verification_code"):
        json_response(route, [PUBLIC_QSO])
        return
    if path.endswith("/rest/v1/rpc/confirm_qso_by_code"):
        json_response(
            route,
            [{**PUBLIC_QSO, "verified_at": "2026-07-30T10:00:00Z", "already_verified": False}],
        )
        return

    json_response(route, [])


AUDIT_JS = r"""
() => {
  const viewportWidth = document.documentElement.clientWidth;
  const viewportHeight = window.innerHeight;
  const all = [...document.querySelectorAll('body *')];
  const visible = all.filter((el) => {
    const style = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return style.display !== 'none' && style.visibility !== 'hidden' &&
      Number(style.opacity) > 0 && r.width > 0 && r.height > 0;
  });
  const descriptor = (el) => {
    const text = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '')
      .replace(/\s+/g, ' ').trim().slice(0, 100);
    return {
      tag: el.tagName.toLowerCase(),
      id: el.id || null,
      classes: typeof el.className === 'string' ? el.className.slice(0, 180) : '',
      text,
      path: (() => {
        const parts = [];
        let node = el;
        while (node && node !== document.body && parts.length < 5) {
          let part = node.tagName.toLowerCase();
          if (node.id) part += '#' + node.id;
          else if (typeof node.className === 'string' && node.className.trim()) {
            part += '.' + node.className.trim().split(/\s+/).slice(0, 2).join('.');
          }
          parts.unshift(part);
          node = node.parentElement;
        }
        return parts.join(' > ');
      })()
    };
  };
  const rect = (el) => {
    const r = el.getBoundingClientRect();
    return {left: +r.left.toFixed(1), top: +r.top.toFixed(1), right: +r.right.toFixed(1),
      bottom: +r.bottom.toFixed(1), width: +r.width.toFixed(1), height: +r.height.toFixed(1)};
  };
  const scrollAncestor = (el) => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (/(auto|scroll)/.test(s.overflowX) && p.scrollWidth > p.clientWidth + 1) return p;
    }
    return null;
  };
  const outOfViewport = visible.filter((el) => {
    const r = el.getBoundingClientRect();
    if (r.right <= viewportWidth + 1 && r.left >= -1) return false;
    return !scrollAncestor(el);
  }).map((el) => ({...descriptor(el), rect: rect(el)}));
  const scrollContainers = visible.filter((el) => {
    const s = getComputedStyle(el);
    return el.scrollWidth > el.clientWidth + 1 && /(auto|scroll)/.test(s.overflowX);
  }).map((el) => ({...descriptor(el), clientWidth: el.clientWidth, scrollWidth: el.scrollWidth,
    rect: rect(el)}));
  const clippedText = visible.filter((el) => {
    if (el.children.length > 0 || !(el.textContent || '').trim()) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) return false;
    const s = getComputedStyle(el);
    return el.scrollWidth > el.clientWidth + 1 &&
      (s.textOverflow === 'ellipsis' || s.overflowX === 'hidden' || s.whiteSpace === 'nowrap');
  }).map((el) => ({...descriptor(el), clientWidth: el.clientWidth,
    scrollWidth: el.scrollWidth, rect: rect(el)}));
  const shrunken = visible.filter((el) => {
    const isControl = el.matches('input:not([type="hidden"]), select, textarea');
    const wrapsControl = el.matches('.input-field') &&
      Boolean(el.querySelector('input:not([type="hidden"]), select, textarea'));
    if ((!isControl && !wrapsControl) || el.matches('.sr-only')) return false;
    return Boolean(scrollAncestor(el)) && el.getBoundingClientRect().width < 96;
  }).map((el) => ({...descriptor(el), clientWidth: el.clientWidth,
    scrollWidth: el.scrollWidth, flexShrink: getComputedStyle(el).flexShrink, rect: rect(el)}));
  const interactive = visible.filter((el) => el.matches(
    'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="radio"]'
  ));
  const smallTargets = interactive.filter((el) => {
    if (el.matches('.sr-only')) return false;
    const target = el.matches('input, select, textarea') ? el.closest('.input-field') || el : el;
    const r = target.getBoundingClientRect();
    return r.width < 44 || r.height < 44;
  }).map((el) => {
    const target = el.matches('input, select, textarea') ? el.closest('.input-field') || el : el;
    return {...descriptor(el), rect: rect(target)};
  });
  const borderlineTargets = interactive.filter((el) => {
    if (el.matches('.sr-only')) return false;
    const target = el.matches('input, select, textarea') ? el.closest('.input-field') || el : el;
    const r = target.getBoundingClientRect();
    const below48 = r.width < 48 || r.height < 48;
    const below44 = r.width < 44 || r.height < 44;
    return below48 && !below44;
  }).map((el) => {
    const target = el.matches('input, select, textarea') ? el.closest('.input-field') || el : el;
    return {...descriptor(el), rect: rect(target)};
  });
  const reviewCompressed = visible.filter((el) => {
    const isControl = el.matches('input:not([type="hidden"]), select, textarea');
    const wrapsControl = el.matches('.input-field') &&
      Boolean(el.querySelector('input:not([type="hidden"]), select, textarea'));
    if ((!isControl && !wrapsControl) || el.matches('.sr-only')) return false;
    const ancestor = scrollAncestor(el);
    const width = el.getBoundingClientRect().width;
    return Boolean(ancestor) && width >= 96 && width < 180;
  }).map((el) => ({...descriptor(el), rect: rect(el), reviewReason: 'control-under-180-in-scroller'}));
  const uncontainedOverflow = visible.filter((el) => {
    if (el.matches('select, option, .sr-only')) return false;
    const style = getComputedStyle(el);
    const clips = /(hidden|clip)/.test(style.overflowX) || /(hidden|clip)/.test(style.overflowY);
    return clips && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
  }).map((el) => ({...descriptor(el), clientWidth: el.clientWidth, scrollWidth: el.scrollWidth,
    clientHeight: el.clientHeight, scrollHeight: el.scrollHeight, rect: rect(el)}));
  const wrappedText = visible.filter((el) => {
    if (el.children.length > 0 || !el.firstChild || el.firstChild.nodeType !== Node.TEXT_NODE) return false;
    if (el.matches('option, script, style, .sr-only')) return false;
    const value = (el.textContent || '').trim();
    if (!value) return false;
    const range = document.createRange();
    range.selectNodeContents(el);
    const lineRects = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1);
    return lineRects.length > 1;
  }).map((el) => ({...descriptor(el), rect: rect(el), reviewReason: 'text-wrap'}));
  const denseRows = visible.filter((el) => {
    if (el instanceof SVGElement) return false;
    const style = getComputedStyle(el);
    if (!['flex', 'inline-flex', 'grid', 'inline-grid'].includes(style.display)) return false;
    const children = [...el.children].filter((child) => visible.includes(child));
    if (children.length < 2 || children.length > 12) return false;
    const r = el.getBoundingClientRect();
    if (r.height > 180 || r.width < 80) return false;
    const childRects = children.map((child) => child.getBoundingClientRect());
    const minLeft = Math.min(...childRects.map((child) => child.left));
    const maxRight = Math.max(...childRects.map((child) => child.right));
    const horizontalFill = (maxRight - minLeft) / Math.max(1, r.width);
    const gap = parseFloat(style.columnGap || style.gap || '0') || 0;
    return horizontalFill > 0.82 || gap < 8;
  }).map((el) => ({...descriptor(el), rect: rect(el), reviewReason: 'dense-flex-grid-row'}));

  // Overlap candidates: sibling boxes with meaningful area. Parent/child containment,
  // fixed backdrops, inline text, and intentionally layered positioned elements are excluded.
  const overlapCandidates = [];
  for (const parent of visible) {
    if (parent instanceof SVGElement) continue;
    const children = [...parent.children].filter((el) => visible.includes(el));
    if (children.length < 2 || children.length > 30) continue;
    const ps = getComputedStyle(parent);
    if (ps.display === 'contents') continue;
    for (let i = 0; i < children.length; i++) {
      for (let j = i + 1; j < children.length; j++) {
        const a = children[i], b = children[j];
        const as = getComputedStyle(a), bs = getComputedStyle(b);
        if (as.position === 'fixed' || bs.position === 'fixed' ||
            as.position === 'absolute' || bs.position === 'absolute') continue;
        const ar = a.getBoundingClientRect(), br = b.getBoundingClientRect();
        const w = Math.min(ar.right, br.right) - Math.max(ar.left, br.left);
        const h = Math.min(ar.bottom, br.bottom) - Math.max(ar.top, br.top);
        if (w > 2 && h > 2 && w * h > 16) {
          overlapCandidates.push({parent: descriptor(parent), a: {...descriptor(a), rect: rect(a)},
            b: {...descriptor(b), rect: rect(b)}, overlap: {width: +w.toFixed(1), height: +h.toFixed(1)}});
        }
      }
    }
  }
  return {
    viewport: {width: viewportWidth, height: viewportHeight},
    document: {
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      bodyClientWidth: document.body.clientWidth,
      bodyScrollWidth: document.body.scrollWidth
    },
    pageOverflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) > viewportWidth + 1,
    outOfViewport,
    scrollContainers,
    clippedText,
    shrunken,
    smallTargets,
    borderlineTargets,
    reviewCompressed,
    uncontainedOverflow,
    wrappedText,
    denseRows,
    overlaps: overlapCandidates
  };
}
"""


def context_init(locale: str, authenticated: bool) -> str:
    auth_json = json.dumps(SESSION if authenticated else None)
    return f"""
(() => {{
  if (location.origin !== 'null') {{
    localStorage.setItem('radio.locale', {json.dumps(locale)});
    Object.keys(localStorage)
      .filter((key) => key.startsWith('radio.draft.qso.'))
      .forEach((key) => localStorage.removeItem(key));
    const key = {json.dumps(AUTH_STORAGE_KEY)};
    const session = {auth_json};
    if (session) localStorage.setItem(key, JSON.stringify(session));
    else localStorage.removeItem(key);
  }}
}})();
"""


def wait_ready(page: Page) -> None:
    page.wait_for_load_state("domcontentloaded")
    try:
        page.wait_for_load_state("networkidle", timeout=5000)
    except Exception:
        pass
    page.wait_for_timeout(500)


def click_radio(page: Page, index: int) -> None:
    radios = page.get_by_role("radio")
    if radios.count() > index:
        radios.nth(index).click()
        page.wait_for_timeout(250)


def click_first_delete(page: Page) -> None:
    candidates = page.locator("button").filter(has=page.locator("svg"))
    for i in range(candidates.count()):
        button = candidates.nth(i)
        label = (button.get_attribute("aria-label") or "").lower()
        if ("delete" in label or "删除" in label) and button.is_visible():
            button.click()
            page.wait_for_timeout(250)
            return
    raise RuntimeError("delete button not found")


SCENARIOS = [
    {"name": "home", "path": "/", "roles": ("guest", "admin")},
    {"name": "login", "path": "/auth/login", "roles": ("guest",)},
    {"name": "auth-callback", "path": "/auth/callback", "roles": ("guest", "admin")},
    {"name": "qso-list", "path": "/qso", "roles": ("guest", "admin")},
    {"name": "qso-detail", "path": f"/qso/{QSO_ID}", "roles": ("guest", "admin")},
    {"name": "qso-new-quick", "path": "/qso/new", "roles": ("admin",)},
    {"name": "qso-new-standard", "path": "/qso/new", "roles": ("admin",), "action": "standard"},
    {"name": "qso-edit", "path": f"/qso/{QSO_ID}/edit", "roles": ("admin",)},
    {"name": "qso-delete-dialog", "path": "/qso", "roles": ("admin",), "action": "delete"},
    {"name": "equipment-list", "path": "/equipment", "roles": ("guest", "admin")},
    {"name": "equipment-new", "path": "/equipment/new", "roles": ("admin",)},
    {"name": "equipment-edit", "path": f"/equipment/{EQUIPMENT_ID}", "roles": ("admin",)},
    {"name": "qsl-list", "path": "/qsl", "roles": ("guest", "admin")},
    {"name": "settings", "path": "/settings", "roles": ("admin",)},
    {"name": "adif-import", "path": "/adif", "roles": ("admin",)},
    {"name": "adif-export", "path": "/adif", "roles": ("admin",), "action": "export"},
    {"name": "confirmation-entry", "path": "/qso/confirm", "roles": ("guest",)},
    {"name": "confirmation-result", "path": "/qso/confirm/0123-ABCD", "roles": ("guest",)},
    {"name": "confirmation-short-link", "path": "/0123-ABCD", "roles": ("guest",)},
    {"name": "mobile-drawer", "path": "/qso", "roles": ("guest", "admin"), "action": "drawer"},
]


def run_action(page: Page, action: str | None) -> None:
    if action == "standard":
        click_radio(page, 1)
    elif action == "delete":
        click_first_delete(page)
    elif action == "export":
        click_radio(page, 1)
    elif action == "drawer":
        page.locator("header button").first.click()
        page.wait_for_timeout(250)


def new_context(browser: Any, locale: str, role: str) -> BrowserContext:
    context = browser.new_context(
        viewport=VIEWPORT,
        device_scale_factor=1,
        locale="zh-CN" if locale == "zh" else "en-US",
        color_scheme="dark",
        reduced_motion="reduce",
    )
    context.add_init_script(context_init(locale, role == "admin"))
    context.route("**/*", mock_supabase)
    return context


def render_report(output: Path, results: list[dict[str, Any]]) -> None:
    rows = []
    figures = []
    for result in results:
        metrics = result["audit"]
        hard = (
            int(metrics["pageOverflow"])
            + len(metrics["outOfViewport"])
            + len(metrics["overlaps"])
            + len(metrics["shrunken"])
        )
        heuristic = (
            len(metrics["overlaps"])
            + len(metrics["clippedText"])
            + len(metrics["shrunken"])
            + len(metrics["smallTargets"])
        )
        rows.append(
            "<tr>"
            f"<td><a href='{html.escape(result['screenshot'])}'>{html.escape(result['name'])}</a></td>"
            f"<td>{result['locale']}</td><td>{result['role']}</td>"
            f"<td class='{'bad' if hard else ''}'>{hard}</td><td>{heuristic}</td>"
            f"<td>{len(metrics['scrollContainers'])}</td>"
            f"<td><code>{html.escape(result['finalPath'])}</code></td>"
            "</tr>"
        )
        figures.append(
            "<figure>"
            f"<a href='{html.escape(result['screenshot'])}'><img loading='lazy' "
            f"src='{html.escape(result['screenshot'])}' alt='{html.escape(result['name'])}'></a>"
            f"<figcaption>{html.escape(result['locale'])} / {html.escape(result['role'])} / "
            f"{html.escape(result['name'])}</figcaption></figure>"
        )
    report = f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>393x852 mobile UI audit</title><style>
body{{font:16px/1.5 system-ui;margin:24px;background:#111;color:#eee}} a{{color:#7dd3fc}}
table{{border-collapse:collapse;width:100%}} th,td{{padding:8px;border-bottom:1px solid #444;text-align:left}}
.bad{{color:#fca5a5;font-weight:700}} code{{font-size:.875em}} .note{{max-width:80ch;color:#bbb}}
.grid{{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:16px;margin-top:32px}}
figure{{margin:0;border:1px solid #444;background:#181818}} img{{display:block;width:100%;height:420px;object-fit:cover;object-position:top}}
figcaption{{padding:8px;color:#ccc}}
</style></head><body><h1>393×852 mobile UI audit</h1>
<p class="note">Hard = page-level overflow, elements escaping without a scroll ancestor, sibling overlap,
or form controls compressed below 96px inside a horizontal scroller. Heuristic = clipped text and touch
targets under 44×44. Open each scenario name for visual review.</p>
<table><thead><tr><th>Scenario</th><th>Locale</th><th>Role</th><th>Hard</th><th>Heuristic</th><th>Inner scroll</th><th>Final path</th></tr></thead>
<tbody>{''.join(rows)}</tbody></table><section class="grid">{''.join(figures)}</section></body></html>"""
    (output / "index.html").write_text(report, encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description="Audit the SPA at 393x852 with deterministic mocks")
    parser.add_argument("--base-url", default="http://127.0.0.1:5178")
    parser.add_argument(
        "--output",
        default=".sisyphus/evidence/mobile-ui-393x852",
        help="Directory for screenshots and reports",
    )
    parser.add_argument("--locale", choices=("en", "zh", "all"), default="all")
    parser.add_argument("--keep-output", action="store_true")
    args = parser.parse_args()

    output = Path(args.output).resolve()
    if output.exists() and not args.keep_output:
        shutil.rmtree(output)
    output.mkdir(parents=True, exist_ok=True)
    locales = ("en", "zh") if args.locale == "all" else (args.locale,)
    results: list[dict[str, Any]] = []
    browser_errors: list[str] = []

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=CHROME, headless=True)
        try:
            for locale in locales:
                for role in ("guest", "admin"):
                    context = new_context(browser, locale, role)
                    page = context.new_page()
                    page.on("console", lambda msg: browser_errors.append(f"console:{msg.type}:{msg.text}") if msg.type == "error" else None)
                    page.on("pageerror", lambda error: browser_errors.append(f"pageerror:{error}"))
                    try:
                        for scenario in SCENARIOS:
                            if role not in scenario["roles"]:
                                continue
                            slug = f"{locale}-{role}-{scenario['name']}"
                            page.goto(args.base_url.rstrip("/") + scenario["path"], wait_until="domcontentloaded")
                            wait_ready(page)
                            action_error = None
                            try:
                                run_action(page, scenario.get("action"))
                            except Exception as error:
                                action_error = f"{type(error).__name__}: {error}"
                            wait_ready(page)
                            screenshot = f"{slug}.png"
                            page.screenshot(path=str(output / screenshot), full_page=True)
                            audit = page.evaluate(AUDIT_JS)
                            results.append(
                                {
                                    "name": scenario["name"],
                                    "locale": locale,
                                    "role": role,
                                    "requestedPath": scenario["path"],
                                    "finalPath": urlparse(page.url).path,
                                    "title": page.title(),
                                    "actionError": action_error,
                                    "screenshot": screenshot,
                                    "audit": audit,
                                }
                            )
                            print(
                                f"[{locale}/{role}] {scenario['name']}: "
                                f"pageOverflow={audit['pageOverflow']} out={len(audit['outOfViewport'])} "
                                f"overlap={len(audit['overlaps'])} shrink={len(audit['shrunken'])} "
                                f"clip={len(audit['clippedText'])} small={len(audit['smallTargets'])}"
                            )
                    finally:
                        context.close()
        finally:
            browser.close()

    summary = {
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "viewport": VIEWPORT,
        "baseUrl": args.base_url,
        "scenarioCount": len(results),
        "hardFailureCount": sum(
            int(item["audit"]["pageOverflow"])
            + len(item["audit"]["outOfViewport"])
            + len(item["audit"]["overlaps"])
            + len(item["audit"]["shrunken"])
            for item in results
        ),
        "browserErrors": sorted(set(browser_errors)),
        "results": results,
    }
    (output / "results.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    render_report(output, results)
    print(f"Report: {output / 'index.html'}")
    print(f"JSON:   {output / 'results.json'}")
    if summary["browserErrors"]:
        print(f"Browser errors: {len(summary['browserErrors'])}", file=sys.stderr)
    return 1 if summary["hardFailureCount"] or summary["browserErrors"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
