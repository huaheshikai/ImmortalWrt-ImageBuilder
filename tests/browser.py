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
    assert page.locator('#next').is_disabled()
    assert page.locator('#build-stage').is_hidden()
    page.locator('#device-search').fill('R3S')
    page.locator('#device-results button').filter(has_text='FriendlyARM').click()
    assert page.locator('#next').is_enabled()
    page.locator('#next').click()
    assert page.locator('#device-stage').is_hidden()
    assert page.locator('#build-stage').is_visible()
    assert page.locator('#version').input_value() == '25.12'
    assert page.locator('[name=profile]').count() == 0
    default_count = page.locator('#packages input:checked').count()
    assert default_count > 0
    assert page.locator('#packages p, #packages small, #packages .tag').count() == 0
    assert page.locator('#packages strong').first.evaluate("el => getComputedStyle(el).color") == 'rgb(0, 0, 0)'
    page.locator('#clear').click()
    assert page.locator('#packages input:checked').count() == 0
    page.locator('#reset').click()
    assert page.locator('#packages input:checked').count() == default_count
    page.locator('#search').fill('quickfile')
    page.get_by_role('checkbox', name='luci-app-quickfile', exact=True).check()
    assert page.locator('#conflict').is_visible()
    assert page.locator('#submit').is_disabled()
    page.locator('#reset').click()
    page.locator('#search').fill('no-such-plugin-123')
    assert page.locator('#empty').is_visible()
    page.locator('#search').fill('')
    page.locator('#version').select_option('24.10')
    assert page.locator('#packages input:checked').count() > 0
    page.locator('#change-device').click()
    page.locator('#next').click()
    assert page.locator('#version').input_value() == '24.10'
    captured = []
    def submit(route):
        captured.append(route.request.post_data_json)
        route.fulfill(status=202, content_type='application/json', body='{"message":"构建请求已提交","actionsUrl":"https://github.com/huaheshikai/ImmortalWrt-ImageBuilder/actions"}')
    page.route('**/api/build', submit)
    page.locator('#parameters').locator('..').evaluate('el => el.open = true')
    page.locator('[name=custom_router_ip]').fill('192.168.80.1')
    assert page.locator('#password').count() == 0
    page.locator('#submit').click()
    expect(page.locator('#status')).to_have_text('构建请求已提交')
    assert captured[0]['inputs']['profile'] == 'friendlyarm_nanopi-r3s'
    assert captured[0]['inputs']['custom_router_ip'] == '192.168.80.1'
    assert captured[0]['workflow'] == 'build-rockchip-immortalWrt-24.10.x.yml'
    assert 'password' not in captured[0]
    assert page.locator('#actions-link').is_visible()
    page.screenshot(path='/tmp/immortalwrt-desktop.png', full_page=True)
    page.set_viewport_size({'width': 390, 'height': 844})
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.screenshot(path='/tmp/immortalwrt-mobile.png', full_page=True)
    page.locator('#change-device').click()
    page.locator('#device-search').fill('no-such-router-123')
    assert page.locator('#device-empty').is_visible()
    assert page.locator('#next').is_disabled()
    page.locator('#device-search').fill('GL MT6000')
    assert page.locator('#device-results button').count() == 1
    page.locator('#device-search').press('Enter')
    assert page.locator('#build-stage').is_visible()
    assert page.locator('#version').input_value() == '25.12'
    page.locator('#change-device').click()
    page.locator('#device-search').fill('树莓派')
    page.locator('#device-results button').filter(has_text='rpi-4').click()
    page.locator('#next').click()
    assert page.locator('#version').input_value() == '25.12'
    assert page.locator('#workflow').input_value() == 'build-openwrt-RaspBerryPi-25.12.x.yml'
    page.locator('#version').select_option('24.10')
    assert page.locator('#workflow').input_value() == 'build-openwrt-RaspBerryPi-24.10.x.yml'
    page.locator('#change-device').click()
    page.locator('#device-search').fill('x86')
    page.locator('#device-results button').filter(has=page.get_by_text('x86-64', exact=True)).first.click()
    page.locator('#next').click()
    assert page.locator('[name=profile]').count() == 1
    assert page.locator('[name=profile]').input_value() == '1G'
    page.locator('#change-device').click()
    page.screenshot(path='/tmp/immortalwrt-model-search.png', full_page=True)
    assert not errors, errors
    browser.close()
    print('Browser checks passed: device search, next step, model mapping, package styling, version switching, submission, mobile layout.')
