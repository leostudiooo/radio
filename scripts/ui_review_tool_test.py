#!/usr/bin/env python3
"""Interaction and responsive-layout smoke test for the generated UI review tool."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from playwright.sync_api import Page, sync_playwright


CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"


def assert_no_page_overflow(page: Page) -> None:
	metrics = page.evaluate(
		"""() => ({
			clientWidth: document.documentElement.clientWidth,
			scrollWidth: document.documentElement.scrollWidth,
			bodyScrollWidth: document.body.scrollWidth
		})"""
	)
	assert metrics["scrollWidth"] <= metrics["clientWidth"] + 1, metrics
	assert metrics["bodyScrollWidth"] <= metrics["clientWidth"] + 1, metrics


def assert_desktop_viewport_locked(page: Page) -> None:
	metrics = page.evaluate(
		"""() => ({
			clientHeight: document.documentElement.clientHeight,
			scrollHeight: document.documentElement.scrollHeight,
			bodyScrollHeight: document.body.scrollHeight
		})"""
	)
	assert metrics["scrollHeight"] <= metrics["clientHeight"] + 1, metrics
	assert metrics["bodyScrollHeight"] <= metrics["clientHeight"] + 1, metrics


def test_desktop(browser: object, uri: str, output: Path) -> None:
	context = browser.new_context(viewport={"width": 1440, "height": 1000}, color_scheme="dark")
	page = context.new_page()
	page.set_default_timeout(5000)
	page.goto(uri, wait_until="networkidle", timeout=10000)

	assert page.locator(".marker").count() > 0
	assert page.locator(".nav-row").count() == 54
	assert_no_page_overflow(page)
	assert_desktop_viewport_locked(page)

	marker = page.locator(".marker").first
	marker_id = marker.get_attribute("data-marker-id")
	assert marker_id
	marker.click()
	page.locator('[data-status="confirmed"]').click()
	stored_status = page.evaluate(
		"""(markerId) => JSON.parse(localStorage.getItem('radio.ui-review.v1'))
			.instances[markerId].status""",
		marker_id,
	)
	assert stored_status == "confirmed"

	page.reload(wait_until="networkidle", timeout=10000)
	assert page.locator('[data-status="confirmed"]').get_attribute("aria-checked") == "true"

	page.locator('[data-nav-mode="issues"]').click()
	issue_row = page.locator("[data-issue-id]").first
	issue_id = issue_row.get_attribute("data-issue-id")
	assert issue_id
	issue_row.click()
	page.locator('[data-status="false_positive"]').click()
	page.locator(f'[data-bulk-issue="{issue_id}"]').click()
	bulk_statuses = page.evaluate(
		"""(issueId) => {
			const data = JSON.parse(localStorage.getItem('radio.ui-review.v1'));
			const issue = [...document.querySelectorAll('[data-active-logical]')]
				.find((node) => node.dataset.activeLogical === issueId);
			return {status: data.instances, issueVisible: Boolean(issue)};
		}""",
		issue_id,
	)
	assert bulk_statuses["issueVisible"]
	assert sum(1 for entry in bulk_statuses["status"].values() if entry["status"] == "false_positive") > 1
	exported_review = page.evaluate("JSON.parse(localStorage.getItem('radio.ui-review.v1'))")

	with page.expect_download(timeout=5000) as download_info:
		page.locator("#exportReview").click()
	download = download_info.value
	assert download.suggested_filename.startswith("ui-review-")
	assert download.suggested_filename.endswith(".json")

	page.locator("#resetReview").click()
	page.locator("#confirmReset").click()
	page.locator("#importFile").set_input_files(
		{
			"name": "ui-review-roundtrip.json",
			"mimeType": "application/json",
			"buffer": json.dumps(exported_review).encode(),
		}
	)
	page.wait_for_function(
		"""(expected) => {
			const stored = JSON.parse(localStorage.getItem('radio.ui-review.v1'));
			return JSON.stringify(stored.instances) === JSON.stringify(expected);
		}""",
		arg=exported_review["instances"],
		timeout=5000,
	)
	restored_statuses = page.evaluate(
		"JSON.parse(localStorage.getItem('radio.ui-review.v1')).instances"
	)
	assert restored_statuses == exported_review["instances"]

	assert_desktop_viewport_locked(page)
	page.locator("#inspector").evaluate("(element) => element.scrollTo(0, 0)")
	page.screenshot(path=str(output / "tool-desktop.png"))
	context.close()


def test_mobile(browser: object, uri: str, output: Path) -> None:
	context = browser.new_context(viewport={"width": 393, "height": 852}, color_scheme="dark")
	page = context.new_page()
	page.set_default_timeout(5000)
	page.goto(uri, wait_until="networkidle", timeout=10000)

	assert_no_page_overflow(page)
	page.locator("#railToggle").click()
	assert page.locator("#rail").evaluate("(element) => element.classList.contains('open')")
	assert_no_page_overflow(page)
	page.locator("[data-image-index]").nth(1).click()
	assert page.locator("#imageTitle").text_content() == "IMG-002"
	assert not page.locator("#rail").evaluate("(element) => element.classList.contains('open')")

	page.locator(".marker").first.click()
	page.locator('[data-status="discussion"]').click()
	assert page.locator('[data-status="discussion"]').get_attribute("aria-checked") == "true"
	assert_no_page_overflow(page)
	page.evaluate("window.scrollTo(0, 0)")
	page.screenshot(path=str(output / "tool-mobile-393x852.png"))
	context.close()


def main() -> int:
	parser = argparse.ArgumentParser(description="Test the generated UI review tool")
	parser.add_argument(
		"--tool",
		default=".sisyphus/evidence/mobile-ui-393x852/manual-review/index.html",
	)
	args = parser.parse_args()
	tool = Path(args.tool).resolve()
	assert tool.exists(), f"Review tool not found: {tool}"

	with sync_playwright() as playwright:
		browser = playwright.chromium.launch(executable_path=CHROME, headless=True)
		try:
			test_desktop(browser, tool.as_uri(), tool.parent)
			test_mobile(browser, tool.as_uri(), tool.parent)
		finally:
			browser.close()

	print(f"Review tool verified: {tool}")
	return 0


if __name__ == "__main__":
	raise SystemExit(main())
