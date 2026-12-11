"""Run with: uv run --with playwright python tests/browser.py (Wrangler on :8788)."""
from playwright.sync_api import sync_playwright, expect

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto('http://127.0.0.1:8788')
    page.wait_for_load_state('networkidle')
    assert page.request.get('http://127.0.0.1:8788/catalog.json').status == 200
    unsupported = page.request.get('http://127.0.0.1:8788/api/build')
    assert unsupported.status == 405
    assert 'application/json' in unsupported.headers['content-type']
    assert page.request.get('http://127.0.0.1:8788/api/missing').status == 404
    assert page.locator('#family').input_value() == 'x86-64'
    assert page.locator('#version').input_value() == '25.12'
    default_count = page.locator('#packages input:checked').count()
    assert default_count > 0
    page.locator('#clear').click()
    assert page.locator('#packages input:checked').count() == 0
    page.locator('#reset').click()
    assert page.locator('#packages input:checked').count() == default_count
    page.locator('#search').fill('quickfile')
    assert page.locator('#packages .package').count() >= 1
    page.get_by_role('checkbox', name='luci-app-quickfile', exact=True).check()
    assert page.locator('#conflict').is_visible()
    assert page.locator('#submit').is_disabled()
    page.locator('#reset').click()
    page.locator('#search').fill('no-such-plugin-123')
    assert page.locator('#empty').is_visible()
    page.locator('#search').fill('')
    page.locator('#version').select_option('24.10')
    assert page.locator('#packages input:checked').count() > 0
    page.locator('#family').select_option('无线路由器')
    assert page.locator('[name=profile] option').count() > 100
    page.locator('#family').select_option('x86-64')
    page.route('**/api/build', lambda route: route.fulfill(status=202, content_type='application/json', body='{"message":"构建请求已提交","actionsUrl":"https://github.com/huaheshikai/ImmortalWrt-ImageBuilder/actions"}'))
    assert page.locator('#password').count() == 0
    page.locator('#submit').click()
    expect(page.locator("#status")).to_have_text("构建请求已提交")
    assert page.locator('#actions-link').is_visible()
    page.screenshot(path='/tmp/immortalwrt-desktop.png', full_page=True)
    page.set_viewport_size({'width': 390, 'height': 844})
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.screenshot(path='/tmp/immortalwrt-mobile.png', full_page=True)
    assert not errors, errors
    browser.close()
    print('Browser checks passed: selection, conflicts, versions, parameters, submission, mobile layout.')
