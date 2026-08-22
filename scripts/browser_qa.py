"""Local browser smoke test for OmniAgent.Work.

Run through the webapp-testing skill's with_server.py helper or against an
already-running local server by setting OMNIAGENT_QA_URL.
"""

import json
import os
from pathlib import Path

from playwright.sync_api import TimeoutError as PlaywrightTimeoutError, sync_playwright


BASE_URL = os.environ.get("OMNIAGENT_QA_URL", "http://127.0.0.1:3107")
ARTIFACTS = Path(".artifacts/browser")
ARTIFACTS.mkdir(parents=True, exist_ok=True)


def require(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def record_failed_request(request) -> None:
    failure = request.failure or "unknown failure"
    # Next.js cancels speculative RSC prefetches when Playwright navigates away.
    # These never back a user-visible request and are expected during this flow.
    if "_rsc=" in request.url and failure == "net::ERR_ABORTED":
        return
    failed_requests.append(f"{request.method} {request.url}: {failure}")


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True)
    context = browser.new_context(viewport={"width": 1440, "height": 1000})
    page = context.new_page()
    console_errors: list[str] = []
    failed_requests: list[str] = []
    page.on("console", lambda message: console_errors.append(message.text) if message.type == "error" else None)
    page.on("requestfailed", record_failed_request)

    response = page.goto(f"{BASE_URL}/en/auth", wait_until="networkidle")
    require(response is not None and response.ok, "Authentication page did not load")
    page.locator(".auth-switch button").click()
    page.locator("#auth-name").fill("Browser QA")
    page.locator("#auth-org").fill("Browser QA Studio")
    page.locator("#auth-email").fill("browser.qa@example.test")
    page.locator("#auth-password").fill("local-test-password-2026")
    page.locator(".auth-form button[type=submit]").click()
    page.wait_for_url("**/en/app", timeout=20_000)
    page.wait_for_load_state("networkidle")
    require(page.locator(".app-sidebar").is_visible(), "Authenticated workspace did not load")
    require("Live" not in page.locator(".sidebar-runtime").inner_text(), "Pinned runtime version was presented as live health")

    response = page.goto(f"{BASE_URL}/en", wait_until="networkidle")
    require(response is not None and response.ok, "English marketing page did not load")
    require(page.locator("h1").count() == 1, "Marketing page must have one primary heading")
    require(page.locator("#hero-outcome").is_visible(), "Outcome composer is not visible")
    page.screenshot(path=str(ARTIFACTS / "home-desktop.png"), full_page=True)

    for locale in ["zh-CN", "zh-TW", "ja", "ko"]:
        response = page.goto(f"{BASE_URL}/{locale}", wait_until="networkidle")
        require(response is not None and response.ok, f"{locale} marketing page did not load")
        require(page.locator(f'[data-locale="{locale}"]').count() == 1, f"{locale} locale marker is missing")
        require(page.locator("h1").inner_text().strip() != "", f"{locale} heading is empty")

    page.goto(f"{BASE_URL}/en", wait_until="networkidle")
    goal = "Build a governed customer onboarding workflow that verifies documents, updates CRM records, and asks before sending messages."
    page.locator("#hero-outcome").fill(goal)
    page.locator(".outcome-composer .button-acid").click()
    page.wait_for_url("**/en/app/build**", timeout=15_000)
    page.wait_for_load_state("networkidle")
    require(page.locator("#builder-goal").input_value() == goal, "Marketing intent was not carried into the builder")
    page.screenshot(path=str(ARTIFACTS / "builder-describe.png"), full_page=True)

    page.locator(".builder-actions-right .button-dark").click()
    page.locator(".stage-button.is-active").filter(has_text="Clarify").wait_for(timeout=20_000)
    require(page.locator(".builder-assistant").is_visible(), "Builder copilot is not visible")
    page.screenshot(path=str(ARTIFACTS / "builder-clarify.png"), full_page=False)

    for _ in range(3):
        page.locator(".builder-actions-right .button-dark").click()
    page.locator(".form-success").wait_for(timeout=15_000)
    page.locator(".builder-actions-right .button-dark").click()
    page.locator(".builder-actions-right .button-dark").click()
    require(page.locator(".builder-main select").count() >= 1, "Sandbox trigger control is missing")
    page.locator(".builder-actions-right .button-acid").click()
    try:
        page.wait_for_url("**/en/app/projects/**", timeout=20_000)
    except PlaywrightTimeoutError as caught:
        builder_error = page.locator(".form-error").inner_text() if page.locator(".form-error").count() else "no rendered error"
        raise AssertionError(f"Builder did not create the project: {builder_error}") from caught
    page.wait_for_load_state("networkidle")
    require(page.locator(".project-hero h1").inner_text().strip() != "", "Created project title is missing")
    page.get_by_role("tab", name="Overview").click()
    require(page.locator(".agent-card").count() >= 3, "Generated agent team is incomplete")
    require("not connected" in page.locator(".agent-card").first.inner_text().lower(), "Requested capabilities were presented as connected tools")
    page.screenshot(path=str(ARTIFACTS / "project-overview.png"), full_page=False)

    page.get_by_role("tab", name="Plan").click()
    require("no automatic pass/fail" in page.locator(".dashboard-grid").inner_text().lower(), "Acceptance criteria were presented as executed tests")

    page.get_by_role("tab", name="Runs").click()
    page.locator(".run-console").wait_for(timeout=20_000)
    require(page.locator("#run-input").count() == 0, "Builder did not queue the promised sandbox run")
    require(page.locator(".run-event").count() > 0, "Run did not produce observable events")
    page.locator(".approval-detail").wait_for(timeout=30_000)
    require("prepared artifact" in page.locator(".approval-preview").inner_text().lower(), "Artifact review did not render the prepared artifact")
    page.get_by_role("button", name="Accept artifact").click()
    page.locator(".run-summary .status-success").wait_for(timeout=20_000)
    run_summary = " ".join(page.locator(".run-summary").all_inner_texts())
    require("Runtime" in run_summary and "mock" in run_summary, "Run runtime was mislabeled or missing")
    require("Sandbox passed" not in run_summary, "Sandbox mode was presented as an unmeasured pass result")
    page.screenshot(path=str(ARTIFACTS / "run-console.png"), full_page=False)

    page.goto(f"{BASE_URL}/en/app/settings", wait_until="networkidle")
    require(page.locator(".settings-layout").is_visible(), "Settings console is not visible")
    require(page.locator(".settings-main .settings-section").count() >= 2, "LLM provider configuration is missing")
    page.locator(".page-head .button-acid").click()
    page.locator(".modal-card input[type=password]").fill("sk-browser-test-secret")
    page.locator(".modal-actions .button-acid").click()
    page.locator(".provider-grid").wait_for(timeout=20_000)
    require("sk-browser-test-secret" not in page.locator(".provider-card").inner_text(), "Provider secret was rendered back to the browser")
    require("Connectivity not tested" in page.locator(".provider-card").inner_text(), "Saved provider was presented as verified")

    page.goto(f"{BASE_URL}/en/app/team", wait_until="networkidle")
    page.locator(".page-head .button-acid").click()
    page.locator("#invite-email").fill("invitee.browser.qa@example.test")
    page.locator(".modal-actions .button-acid").click()
    page.locator(".form-success").wait_for(timeout=20_000)
    require("Invitation link created" in page.locator(".form-success").inner_text(), "Invitation creation falsely implied email delivery")

    mobile = browser.new_context(viewport={"width": 375, "height": 812}).new_page()
    mobile.goto(f"{BASE_URL}/en", wait_until="networkidle")
    require(mobile.locator("#hero-outcome").is_visible(), "Mobile outcome composer is not visible")
    require(mobile.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), "Marketing page overflows horizontally on mobile")
    mobile.screenshot(path=str(ARTIFACTS / "home-mobile.png"), full_page=True)

    require(not console_errors, "Browser console errors: " + " | ".join(console_errors))
    require(not failed_requests, "Failed browser requests: " + " | ".join(failed_requests))
    print(json.dumps({
        "status": "passed",
        "locales": 5,
        "flow": "signup -> intent -> blueprint -> project -> run -> artifact acceptance -> provider settings -> invitation link",
        "screenshots": sorted(str(path) for path in ARTIFACTS.glob("*.png")),
    }, indent=2))
    context.close()
    browser.close()
