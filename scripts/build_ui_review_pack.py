#!/usr/bin/env python3
"""Build a numbered, annotated review pack from the mobile layout audit."""

from __future__ import annotations

import argparse
import json
import shutil
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFont


@dataclass(frozen=True)
class LogicalIssue:
    id: str
    title: str
    kind: str
    rationale: str
    source: str


ISSUES = {
    issue.id: issue
    for issue in [
        LogicalIssue(
            "UI-001",
            "QSO callsign filter is compressed",
            "layout",
            "The callsign field collapses to about 26px before the filter row scrolls.",
            "src/routes/qso/+page.svelte:214; src/lib/ui/components/FormInput.svelte:46",
        ),
        LogicalIssue(
            "UI-002",
            "QSO band filter is compressed",
            "layout",
            "The band select collapses to about 54px, hiding its selected value.",
            "src/routes/qso/+page.svelte:224; src/lib/ui/components/FilterBar.svelte:13",
        ),
        LogicalIssue(
            "UI-003",
            "QSO mode filter is compressed",
            "layout",
            "The mode select collapses to about 54px, hiding its selected value.",
            "src/routes/qso/+page.svelte:233; src/lib/ui/components/FilterBar.svelte:13",
        ),
        LogicalIssue(
            "UI-004",
            "QSL notes are clipped without a reveal path",
            "clip",
            "Notes are truncated in data and again visually, with no expansion or detail affordance.",
            "src/routes/qsl/+page.svelte:126; src/routes/qsl/+page.svelte:451",
        ),
        LogicalIssue(
            "UI-005",
            "Mobile navigation toggle has a 20x20 target",
            "touch",
            "The menu icon is the full hit target instead of sitting inside a larger button.",
            "src/lib/ui/components/AppHeader.svelte:55",
        ),
        LogicalIssue(
            "UI-006",
            "Header brand link has a short 24px target",
            "touch",
            "The home link is text-sized vertically and may be difficult to tap reliably.",
            "src/lib/ui/components/AppHeader.svelte:68",
        ),
        LogicalIssue(
            "UI-007",
            "List row action icons have 24x24 targets",
            "touch",
            "View, edit, and delete icons use only 4px padding around a 16px icon.",
            "src/routes/qso/+page.svelte:273; src/routes/equipment/+page.svelte:149",
        ),
        LogicalIssue(
            "UI-008",
            "Equipment active toggle has a 24px target",
            "touch",
            "The [x] control uses its text box as the complete hit target.",
            "src/routes/equipment/+page.svelte:127",
        ),
        LogicalIssue(
            "UI-009",
            "QSL status controls have roughly 30px targets",
            "touch",
            "Sent and received status badges are clickable without additional hit-area padding.",
            "src/routes/qsl/+page.svelte:367",
        ),
        LogicalIssue(
            "UI-010",
            "Filter clear action has a 24px-high target",
            "touch",
            "The clear command is rendered as an unpadded text button.",
            "src/lib/ui/components/FilterBar.svelte:16",
        ),
        LogicalIssue(
            "UI-011",
            "Theme controls have 32x32 targets",
            "touch",
            "Theme icon buttons are below the 44x44 iOS target recommendation.",
            "src/lib/ui/components/ThemeToggle.svelte:52",
        ),
        LogicalIssue(
            "UI-012",
            "Segmented controls are about 28px high",
            "touch",
            "Mode, locale, timezone, and ADIF tabs use compact radio targets.",
            "src/lib/ui/components/SegmentedToggle.svelte:47",
        ),
        LogicalIssue(
            "UI-013",
            "Small command buttons are 32px high",
            "touch",
            "Buttons using the small design-system size fall below the iOS target recommendation.",
            "src/lib/ui/components/Button.svelte:20",
        ),
        LogicalIssue(
            "UI-014",
            "Default command buttons are 40px high",
            "touch",
            "Default buttons and equivalent command links are slightly below 44px.",
            "src/lib/ui/components/Button.svelte:20",
        ),
        LogicalIssue(
            "UI-015",
            "Form controls are about 42px high",
            "touch",
            "Inputs and selects are slightly below the 44px iOS target recommendation.",
            "src/routes/layout.css:85; src/lib/ui/components/FormInput.svelte:53",
        ),
        LogicalIssue(
            "UI-016",
            "Quick-log choice chips are about 34px high",
            "touch",
            "Frequency, report, power, and equipment shortcuts use compact chip targets.",
            "src/lib/ui/components/QSOForm.svelte",
        ),
        LogicalIssue(
            "UI-017",
            "Inline account or login controls have text-sized targets",
            "touch",
            "Login and account dropdown triggers do not provide a mobile-sized hit area.",
            "src/lib/ui/components/UserDropdown.svelte:71; src/lib/ui/components/MobileNavDrawer.svelte:127",
        ),
        LogicalIssue(
            "UI-018",
            "QSL callsign links have 24px-high targets",
            "touch",
            "The callsign is clickable but its hit area is limited to the text line.",
            "src/routes/qsl/+page.svelte:341",
        ),
        LogicalIssue(
            "UI-019",
            "Page-level horizontal overflow",
            "layout",
            "The document is wider than the 393px viewport.",
            "automatic detector",
        ),
        LogicalIssue(
            "UI-020",
            "Element escapes the viewport",
            "layout",
            "A visible element leaves the viewport without a horizontal scroll ancestor.",
            "automatic detector",
        ),
        LogicalIssue(
            "UI-021",
            "Sibling elements overlap",
            "layout",
            "Visible sibling boxes overlap outside intentional positioned layers.",
            "automatic detector",
        ),
        LogicalIssue(
            "UI-022",
            "Unclassified compressed control",
            "layout",
            "A form control inside a horizontal scroller is narrower than 96px.",
            "automatic detector",
        ),
        LogicalIssue(
            "UI-023",
            "Unclassified clipped text",
            "clip",
            "Visible text is clipped or ellipsized and requires manual review.",
            "automatic detector",
        ),
        LogicalIssue(
            "UI-024",
            "Unclassified small touch target",
            "touch",
            "An interactive element is smaller than 44x44 and requires manual review.",
            "automatic detector",
        ),
        LogicalIssue(
            "UI-025",
            "Borderline touch target",
            "touch",
            "An interactive element is at least 44px but below 48px in one dimension.",
            "automatic detector",
        ),
        LogicalIssue(
            "UI-026",
            "Moderately compressed control in a scroller",
            "layout",
            "A form control inside a horizontal scroller is between 96px and 180px wide.",
            "automatic detector",
        ),
        LogicalIssue(
            "UI-027",
            "Hidden or clipped overflow",
            "clip",
            "An element clips content that is larger than its visible box and requires review.",
            "automatic detector",
        ),
        LogicalIssue(
            "UI-028",
            "Wrapped text candidate",
            "layout",
            "A leaf text node occupies multiple rendered lines and may indicate mobile crowding.",
            "automatic detector",
        ),
        LogicalIssue(
            "UI-029",
            "Dense flex or grid row",
            "layout",
            "A flex or grid row is nearly full or has a narrow gap and requires visual review.",
            "automatic detector",
        ),
    ]
}

COLORS = {
    "layout": (255, 74, 74),
    "clip": (255, 177, 52),
    "touch": (44, 205, 255),
}


def classify_shrink(item: dict[str, Any]) -> str:
    text = item.get("text", "")
    if item.get("tag") == "div" and not text:
        return "UI-001"
    if text.startswith(("All bands", "所有波段")):
        return "UI-002"
    if text.startswith(("All modes", "所有模式")):
        return "UI-003"
    return "UI-022"


def classify_clip(item: dict[str, Any]) -> str:
    classes = item.get("classes", "")
    if "max-w-[200px]" in classes and "truncate" in classes:
        return "UI-004"
    return "UI-023"


def classify_touch(item: dict[str, Any]) -> str:
    text = item.get("text", "")
    lowered = text.lower()
    path = item.get("path", "")
    classes = item.get("classes", "")
    tag = item.get("tag", "")
    rect = item["rect"]
    width, height = rect["width"], rect["height"]

    if "header.sticky" in path and lowered in {"toggle navigation", "切换导航"}:
        return "UI-005"
    if "header.sticky" in path and tag == "a" and text == "BA4VUN":
        return "UI-006"
    if width <= 24 and any(word in lowered for word in ("view", "edit", "delete", "查看", "编辑", "删除")):
        return "UI-007"
    if text == "[x]":
        return "UI-008"
    if height <= 30 and text in {"SENT", "PENDING", "CONFIRMED", "已发送", "待处理", "已确认"}:
        return "UI-009"
    if lowered in {"clear", "清除"}:
        return "UI-010"
    if "theme" in lowered or "主题" in text:
        return "UI-011"
    if height == 28:
        return "UI-012"
    if height == 32 and "inline-flex items-center justify-center" in classes:
        return "UI-013"
    if height == 40 and ("inline-flex items-center justify-center" in classes or tag == "a"):
        return "UI-014"
    if tag in {"input", "select", "textarea"}:
        return "UI-015"
    if height == 34 and "border border-[var(--color-border)]" in classes:
        return "UI-016"
    if text == "BA4VUN ▾" or lowered in {"log in", "login", "登录"}:
        return "UI-017"
    if tag == "a" and height <= 24 and "header.sticky" not in path:
        return "UI-018"
    return "UI-024"


def union_rect(first: dict[str, float], second: dict[str, float]) -> dict[str, float]:
    left = min(first["left"], second["left"])
    top = min(first["top"], second["top"])
    right = max(first["right"], second["right"])
    bottom = max(first["bottom"], second["bottom"])
    return {
        "left": left,
        "top": top,
        "right": right,
        "bottom": bottom,
        "width": right - left,
        "height": bottom - top,
    }


def raw_candidates(audit: dict[str, Any]) -> list[dict[str, Any]]:
    candidates: list[dict[str, Any]] = []
    if audit["pageOverflow"]:
        candidates.append(
            {
                "logicalId": "UI-019",
                "rect": {"left": 0, "top": 0, "right": 393, "bottom": 40, "width": 393, "height": 40},
                "target": "document",
                "measurement": audit["document"],
            }
        )
    for item in audit["outOfViewport"]:
        candidates.append(
            {
                "logicalId": "UI-020",
                "rect": item["rect"],
                "target": item.get("text") or item.get("path"),
                "measurement": item["rect"],
            }
        )
    for item in audit["overlaps"]:
        candidates.append(
            {
                "logicalId": "UI-021",
                "rect": union_rect(item["a"]["rect"], item["b"]["rect"]),
                "target": f"{item['a'].get('text', '')} / {item['b'].get('text', '')}".strip(" /"),
                "measurement": item["overlap"],
            }
        )
    for item in audit["shrunken"]:
        candidates.append(
            {
                "logicalId": classify_shrink(item),
                "rect": item["rect"],
                "target": item.get("text") or item.get("path"),
                "measurement": item["rect"],
            }
        )
    for item in audit["clippedText"]:
        candidates.append(
            {
                "logicalId": classify_clip(item),
                "rect": item["rect"],
                "target": item.get("text") or item.get("path"),
                "measurement": item["rect"],
            }
        )
    for item in audit["smallTargets"]:
        candidates.append(
            {
                "logicalId": classify_touch(item),
                "rect": item["rect"],
                "target": item.get("text") or item.get("path"),
                "measurement": item["rect"],
            }
        )
    for field, logical_id in (
        ("borderlineTargets", "UI-025"),
        ("reviewCompressed", "UI-026"),
        ("uncontainedOverflow", "UI-027"),
        ("wrappedText", "UI-028"),
        ("denseRows", "UI-029"),
    ):
        for item in audit.get(field, []):
            candidates.append(
                {
                    "logicalId": logical_id,
                    "rect": item["rect"],
                    "target": item.get("text") or item.get("path"),
                    "measurement": item["rect"],
                }
            )
    return candidates


def rect_key(rect: dict[str, float]) -> tuple[int, int, int, int]:
    return tuple(round(rect[key]) for key in ("left", "top", "right", "bottom"))


def merge_markers(candidates: list[dict[str, Any]]) -> list[dict[str, Any]]:
    grouped: dict[tuple[int, int, int, int], list[dict[str, Any]]] = defaultdict(list)
    for candidate in candidates:
        grouped[rect_key(candidate["rect"])].append(candidate)

    markers = []
    for _, items in sorted(grouped.items(), key=lambda pair: (pair[0][1], pair[0][0])):
        logical_ids = sorted({item["logicalId"] for item in items})
        markers.append(
            {
                "logicalIds": logical_ids,
                "rect": items[0]["rect"],
                "target": next((item["target"] for item in items if item["target"]), ""),
                "measurement": items[0]["measurement"],
            }
        )
    return markers


def font(size: int) -> ImageFont.ImageFont:
    for path in (
        "/System/Library/Fonts/Helvetica.ttc",
        "/System/Library/Fonts/Supplemental/Arial.ttf",
    ):
        try:
            return ImageFont.truetype(path, size=size)
        except OSError:
            continue
    return ImageFont.load_default()


def marker_kind(marker: dict[str, Any]) -> str:
    kinds = {ISSUES[issue_id].kind for issue_id in marker["logicalIds"]}
    if "layout" in kinds:
        return "layout"
    if "clip" in kinds:
        return "clip"
    return "touch"


def annotate_image(
    source: Path,
    target: Path,
    image_id: str,
    state_label: str,
    markers: list[dict[str, Any]],
) -> None:
    original = Image.open(source).convert("RGB")
    banner_height = 54
    sidebar_width = 500
    line_height = 34
    required_height = banner_height + max(original.height, 50 + len(markers) * line_height)
    canvas = Image.new("RGB", (original.width + sidebar_width, required_height), "#101216")
    canvas.paste(original, (0, banner_height))
    draw = ImageDraw.Draw(canvas)
    title_font = font(20)
    body_font = font(15)
    marker_font = font(13)

    draw.rectangle((0, 0, canvas.width, banner_height), fill="#161a20")
    draw.text((14, 14), f"{image_id} | {state_label} | 393x852", fill="white", font=title_font)
    draw.line((original.width, banner_height, original.width, canvas.height), fill="#3b414d", width=2)
    draw.text((original.width + 18, banner_height + 16), "MARKERS", fill="white", font=title_font)

    occupied_labels: list[tuple[int, int, int, int]] = []
    for index, marker in enumerate(markers, start=1):
        marker_id = f"M{index:02d}"
        marker["markerId"] = f"{image_id}/{marker_id}"
        kind = marker_kind(marker)
        color = COLORS[kind]
        rect = marker["rect"]
        left = max(0, round(rect["left"]))
        top = max(0, round(rect["top"])) + banner_height
        right = min(original.width - 1, round(rect["right"]))
        bottom = min(original.height - 1, round(rect["bottom"])) + banner_height
        draw.rectangle((left, top, max(left + 2, right), max(top + 2, bottom)), outline=color, width=3)

        label = marker_id
        label_box = draw.textbbox((0, 0), label, font=marker_font)
        label_width = label_box[2] - label_box[0] + 8
        label_height = label_box[3] - label_box[1] + 6
        label_top = max(banner_height, top - label_height)
        label_left = min(max(0, left), original.width - label_width)
        while any(
            not (
                label_left + label_width <= box[0]
                or label_left >= box[2]
                or label_top + label_height <= box[1]
                or label_top >= box[3]
            )
            for box in occupied_labels
        ):
            label_top += label_height + 1
        occupied_labels.append(
            (label_left, label_top, label_left + label_width, label_top + label_height)
        )
        draw.rectangle(
            (label_left, label_top, label_left + label_width, label_top + label_height), fill=color
        )
        draw.text((label_left + 4, label_top + 2), label, fill="#08090b", font=marker_font)

        side_y = banner_height + 54 + (index - 1) * line_height
        logical = ",".join(marker["logicalIds"])
        measurement = marker["measurement"]
        size = f"{measurement.get('width', '?')}x{measurement.get('height', '?')}"
        target_text = str(marker["target"]).replace("\n", " ").strip()
        if len(target_text) > 34:
            target_text = target_text[:31] + "..."
        draw.rectangle(
            (original.width + 16, side_y + 4, original.width + 24, side_y + 26), fill=color
        )
        draw.text(
            (original.width + 34, side_y),
            f"{marker_id}  {logical}  {size}  {target_text}",
            fill="#e8edf5",
            font=body_font,
        )

    target.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(target, optimize=True)


def render_html(
    output: Path,
    images: list[dict[str, Any]],
    issue_occurrences: dict[str, list[str]],
) -> None:
    logical_issues = []
    for issue_id, issue in ISSUES.items():
        occurrences = issue_occurrences.get(issue_id, [])
        if occurrences:
            logical_issues.append(
                {
                    "logicalId": issue.id,
                    "title": issue.title,
                    "kind": issue.kind,
                    "rationale": issue.rationale,
                    "source": issue.source,
                    "markers": occurrences,
                }
            )
    payload = {
        "viewport": {"width": 393, "height": 852},
        "imageCount": len(images),
        "markerCount": sum(len(image["markers"]) for image in images),
        "logicalIssues": logical_issues,
        "images": images,
    }
    template = Path(__file__).with_name("ui_review_tool.template.html").read_text(encoding="utf-8")
    serialized = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).replace(
        "</", "<\\/"
    )
    document = template.replace("__AUDIT_DATA__", serialized)
    (output / "index.html").write_text(document, encoding="utf-8")


def render_checklist(output: Path, images: list[dict[str, Any]]) -> None:
    lines = [
        "# 393x852 UI 人工审计清单",
        "",
        "引用规则：`IMG-###/M##` 是具体实例，`UI-###` 是跨页面同类逻辑问题。",
        "",
        "## 图像",
        "",
    ]
    for image in images:
        logical = sorted({item for marker in image["markers"] for item in marker["logicalIds"]})
        lines.append(
            f"- [ ] `{image['imageId']}` {image['locale']}/{image['role']}/{image['state']} "
            f"({len(image['markers'])} markers: {', '.join(logical)})"
        )
    lines.extend(["", "## 逻辑问题", ""])
    used = {item for image in images for marker in image["markers"] for item in marker["logicalIds"]}
    for issue_id in ISSUES:
        if issue_id in used:
            lines.append(f"- [ ] `{issue_id}` {ISSUES[issue_id].title}")
    (output / "checklist.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description="Number and annotate every mobile UI audit screenshot")
    parser.add_argument("--audit", default=".sisyphus/evidence/mobile-ui-393x852/results.json")
    parser.add_argument("--output", default=".sisyphus/evidence/mobile-ui-393x852/manual-review")
    args = parser.parse_args()

    audit_path = Path(args.audit).resolve()
    audit_root = audit_path.parent
    output = Path(args.output).resolve()
    if output.exists():
        shutil.rmtree(output)
    (output / "images").mkdir(parents=True)

    audit = json.loads(audit_path.read_text(encoding="utf-8"))
    images = []
    issue_occurrences: dict[str, list[str]] = defaultdict(list)
    for index, result in enumerate(audit["results"], start=1):
        image_id = f"IMG-{index:03d}"
        markers = merge_markers(raw_candidates(result["audit"]))
        annotated_name = f"images/{image_id}__{result['locale']}-{result['role']}-{result['name']}.png"
        state_label = f"{result['locale']}/{result['role']}/{result['name']}"
        annotate_image(
            audit_root / result["screenshot"],
            output / annotated_name,
            image_id,
            state_label,
            markers,
        )
        for marker in markers:
            for issue_id in marker["logicalIds"]:
                issue_occurrences[issue_id].append(marker["markerId"])
        images.append(
            {
                "imageId": image_id,
                "locale": result["locale"],
                "role": result["role"],
                "state": result["name"],
                "requestedPath": result["requestedPath"],
                "finalPath": result["finalPath"],
                "original": result["screenshot"],
                "annotated": annotated_name,
                "markers": markers,
            }
        )

    logical_issues = []
    for issue_id, occurrences in issue_occurrences.items():
        issue = ISSUES[issue_id]
        logical_issues.append(
            {
                "logicalId": issue.id,
                "title": issue.title,
                "kind": issue.kind,
                "rationale": issue.rationale,
                "source": issue.source,
                "occurrenceCount": len(occurrences),
                "markers": occurrences,
                "reviewStatus": "pending",
            }
        )
    manifest = {
        "viewport": audit["viewport"],
        "imageCount": len(images),
        "markerCount": sum(len(image["markers"]) for image in images),
        "logicalIssueCount": len(logical_issues),
        "referenceFormat": {
            "instance": "IMG-###/M##",
            "logicalIssue": "UI-###",
        },
        "logicalIssues": sorted(logical_issues, key=lambda item: item["logicalId"]),
        "images": images,
    }
    (output / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    render_html(output, images, issue_occurrences)
    render_checklist(output, images)
    print(f"Images: {manifest['imageCount']}")
    print(f"Markers: {manifest['markerCount']}")
    print(f"Logical issues: {manifest['logicalIssueCount']}")
    print(f"Review: {output / 'index.html'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
