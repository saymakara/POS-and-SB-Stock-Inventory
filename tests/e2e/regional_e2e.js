// (2 Dec 2026) Phnom Penh AND Regional staff, against the stand-in Supabase API (never touches live data):
//  * KPI Performance: All / Phnom Penh / Regional; Merchant Visit staff count; a Regional staff member scores with the
//    Regional points (KHQR install 3 pts instead of 1)
//  * Settings -> KPI: "Regional Point" per task (kpi_save_rule points_regional) and Regional targets (kpi_save_targets reg_*)
//  * Staff Directory -> Merchant Visit Staff: the list (mv_staff_list) and "Sync from Merchant Visit" (mv_staff_request_sync)
//  * Dashboard: All / Phnom Penh / Regional
//  * Stock Requests: Delete (Super Admin, admin_delete_requisitions)
// Run against a built dist/ (stand-in URL) served on 127.0.0.1:8500 (node tests/e2e/serve-dist.cjs).
const S = require('./lib/standin.js');
const { chromium, B, sleep } = S;
let fails = 0; const ok = (c, m, x) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (!c && x !== undefined ? ' ' + JSON.stringify(x).slice(0, 300) : '')); if (!c) fails++; };
const IGNORE = /WebSocket connection to .*realtime|Failed to load resource|ERR_TUNNEL|net::ERR/;
const calls = [];
const rules = [
  { code: 'KHQR_INSTALL', category: 'KHQR', sub_category: 'KHQR New Installation', description: '', points: 1, points_regional: 3, unit: 'per QR', active: true, is_system: true, sort_order: 10 },
  { code: 'POS_INSTALL', category: 'POS Terminal', sub_category: 'POS New Installation', description: '', points: 5, points_regional: null, unit: 'per terminal', active: true, is_system: true, sort_order: 20 },
];
const targets = { staff_monthly_target: 110, staff_daily_target: 5, branch_monthly_target: 550, branch_daily_target: 25, reg_staff_monthly_target: 90 };
const row = (id, name, br, n) => ({ staff_id: id, staff_name: name, branch_id: br, branch_name: 'Branch ' + br, khqr_install: n, khqr_replace: 0, khqr_materials: 0,
  pos_install: 0, pos_replace: 0, pos_battery: 0, sb_install: 0, sb_replace: 0, sb_maint: 0, sb_return: 0, cc_primary: 0, cc_supp: 0, extra: {} });
const staffRows = [row('20001', 'STAFF Number1', '101', 10), row('30001', 'Regional One', '201', 10), row('30002', 'Regional Two', '201', 4),
  // (3 Dec 2026) a portal account that is not a Merchant Visit staff member: not a KPI staff member any more
  row('20002', 'STAFF Number2', '102', 7),
  // (3 Dec 2026) KPI role Special Shift (shown under 100 Special Shift; its own option in the region switch)
  row('20090', 'SHIFT Person', '105', 12)];
let mvState = { requested_at: null, requested_by: null, last_sync_at: '2026-12-02T01:00:00Z', last_count: 3, last_regional: 2, last_result: { added: 3, changed: 0, removed: 0 } };
const mvStaff = [
  { staff_id: '20090', name: 'SHIFT Person', branch_text: '105 Branch', branch_id: '105', supervisor: '', region: 'Phnom Penh', active: true, manager: false, zone_lead: false, in_sheet: true },
  { staff_id: '20001', name: 'STAFF Number1', branch_text: '101 Branch', branch_id: '101', supervisor: '', region: 'Phnom Penh', active: true, manager: false, zone_lead: false, in_sheet: true },
  { staff_id: '30001', name: 'Regional One', branch_text: '201 Siem Reap', branch_id: '201', supervisor: '', region: 'Regional', active: true, manager: false, zone_lead: false, in_sheet: true },
  { staff_id: '30002', name: 'Regional Two', branch_text: '201 Siem Reap', branch_id: '201', supervisor: '', region: 'Regional', active: true, manager: false, zone_lead: true, in_sheet: true },
  // (3 Dec 2026) no task yet in the period; the app's branch text starts with the code, as in the live Staff tab
  { staff_id: '30003', name: 'Regional Idle', branch_text: '201-Siem Reap Provincial Branch', branch_id: '201', supervisor: '', region: 'Regional', active: true, manager: false, zone_lead: false, in_sheet: true },
];
const json = (route, code, o) => route.fulfill({ status: code, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range' }, body: JSON.stringify(o) });
const summary = () => ({ rules, targets, staff: staffRows, daily: [], weekly: [], quarterly: [], monthly: [], monthly_staff: [], daily_staff: [], daily_branch: [] });
async function api(route) {
  const req = route.request(), url = new URL(req.url()), path = url.pathname, body = req.postData() ? JSON.parse(req.postData()) : null;
  if (/rpc\/kpi_dashboard_summary(_lite)?$/.test(path)) return json(route, 200, summary());
  if (/rpc\/kpi_dashboard_staff_slice(_lite)?$/.test(path)) return json(route, 200, { rules, targets, staff: staffRows });
  if (path === '/rest/v1/rpc/kpi_get_settings_fast') return json(route, 200, { rules, targets });
  if (path === '/rest/v1/rpc/kpi_management_list') return json(route, 200, [{ staff_id: '20090', staff_name: 'SHIFT Person', level: 'SPECIAL_SHIFT' }]);
  if (path === '/rest/v1/kpi_point_rules') return json(route, 200, rules);
  if (path === '/rest/v1/rpc/kpi_save_rule') {
    calls.push(['rule', body.p]); const r = rules.find((x) => x.code === body.p.code);
    Object.assign(r, { points: body.p.points }, 'points_regional' in body.p ? { points_regional: body.p.points_regional } : {});
    return json(route, 200, r);
  }
  if (path === '/rest/v1/rpc/kpi_save_targets') { calls.push(['targets', body.p]); Object.assign(targets, body.p); return json(route, 200, targets); }
  if (path === '/rest/v1/rpc/mv_staff_list') return json(route, 200, { staff: mvStaff, state: mvState });
  if (path === '/rest/v1/rpc/mv_staff_request_sync') { calls.push(['sync']); mvState = Object.assign({}, mvState, { requested_at: new Date().toISOString() }); return json(route, 200, mvState); }
  if (path === '/rest/v1/rpc/admin_delete_requisitions') { calls.push(['req_delete', body.p]); S.state.reqs = S.state.reqs.filter((r) => !body.p.ids.includes(r.req_id)); return json(route, 200, { deleted: 1, ids: body.p.ids }); }
  if (path === '/rest/v1/branches' && req.method() === 'GET') {
    return json(route, 200, S.BR.map((id) => ({ id, code: id, name: id === '100' ? 'Head Office' : 'Branch ' + id, region: 'Phnom Penh' }))
      .concat([{ id: '201', code: '201', name: 'Siem Reap Branch', region: 'Provincial' }]));
  }
  return S.api(route);
}
S.state.reqs.unshift({ req_id: 'REQ-20261202-DEL001', date: '2026-12-02 09:00', branch_id: '101', branch_name: 'Branch 101', staff: 'STAFF Number1 (20001)', pos_qty: 1, sb_qty: 0,
  reason: 'Test request', status: 'DISPATCHED', arranged_devices: [], type: 'STOCK_REQUEST', return_serials: [] });
(async () => {
  const b = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const ctx = await b.newContext({ viewport: { width: 1600, height: 1000 } }); await ctx.route(B + '/**', api);
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !IGNORE.test(m.text())) errs.push(m.text()); });
  await p.goto('http://127.0.0.1:' + (process.env.DIST_PORT || '8500') + '/index.html');
  await p.waitForSelector('#empId', { state: 'visible' }); await p.fill('#empId', '8986'); await p.fill('#pw', 'Secret123'); await p.click('button[type=submit]');
  await p.waitForFunction(() => /Dashboard/.test(document.body.innerText), null, { timeout: 30000 }); await sleep(1500);

  // ---- Dashboard: All / Phnom Penh / Regional
  const dashTabs = p.locator('[aria-label="Dashboard region"] [role=tab]');
  ok(await dashTabs.count() === 3 && /All/.test(await dashTabs.nth(0).innerText()) && await dashTabs.nth(0).getAttribute('aria-selected') === 'true', 'Dashboard: All / Phnom Penh / Regional (All by default)');
  await dashTabs.nth(2).click(); await sleep(500);
  ok(await dashTabs.nth(2).getAttribute('aria-selected') === 'true', 'Dashboard: Regional selected');
  await dashTabs.nth(0).click(); await sleep(300);

  // ---- KPI Performance
  await p.locator('aside, nav').getByText('KPI Performance', { exact: true }).first().click();
  await p.waitForFunction(() => /Regional One/.test(document.querySelector('main')?.innerText || ''), null, { timeout: 30000 }).catch(() => {}); await sleep(1500);
  const regionTabs = p.locator('[aria-label="KPI region"] [role=tab]');
  ok(await regionTabs.count() === 4 && /Special Shift/.test(await regionTabs.nth(3).innerText()), 'KPI Performance: All / Phnom Penh / Regional / Special Shift');
  const staffRow = (name) => p.locator('main tbody tr').filter({ hasText: name }).first();
  const main = () => p.locator('main').innerText();
  ok(/STAFF Number1/.test(await main()) && /Regional One/.test(await main()) && /Regional Two/.test(await main()), 'All: Phnom Penh and Regional staff (Merchant Visit staff count too)');
  ok(await p.locator('main tbody tr').filter({ hasText: /STAFF Number2\b/ }).count() === 0, 'a portal account outside the Merchant Visit staff list is not a KPI staff member');
  ok(await p.locator('main tbody tr').filter({ hasText: 'Regional Idle' }).count() > 0, 'a Merchant Visit staff member with no task yet is listed (0 points)');
  const rOne = await staffRow('Regional One').innerText().catch(() => '');
  const pOne = await staffRow('STAFF Number1').innerText().catch(() => '');
  ok(/\b30\b/.test(rOne) && !/\b30\b/.test(pOne) && /\b10\b/.test(pOne), 'the same 10 KHQR installs: Regional One 30 pts (Regional points 3), STAFF Number1 10 pts (1)', { rOne, pOne });
  await regionTabs.nth(2).click(); await sleep(1200);
  ok(/Regional One/.test(await main()) && !(await p.locator('main tbody tr').filter({ hasText: 'STAFF Number1' }).count()), 'Regional: Regional staff only');
  await regionTabs.nth(1).click(); await sleep(1200);
  ok(/STAFF Number1/.test(await main()) && !(await p.locator('main tbody tr').filter({ hasText: 'Regional One' }).count()), 'Phnom Penh: Phnom Penh staff only');
  const pctOf = (t) => (t.match(/\b\d+(\.\d+)?%/) || [''])[0];
  // the staff table row (KPI by Staff), which has the Target %
  const gridRow = (name) => p.locator('main [class*="grid-cols-[24px_minmax("]').filter({ hasText: name }).first().innerText().catch(() => '');
  const ssInPP = pctOf(await gridRow('SHIFT Person'));
  ok(await p.evaluate(() => localStorage.getItem('kpi_region_view_v1')) === 'PP', 'the choice is remembered on this computer');
  // (3 Dec 2026) Special Shift: only the Special Shift staff, shown under 100 Special Shift
  await regionTabs.nth(3).click(); await sleep(1200);
  const ssTxt = await staffRow('SHIFT Person').innerText().catch(() => '');
  ok(/Special Shift/.test(ssTxt) && /\b100\b/.test(ssTxt) && !(await p.locator('main tbody tr').filter({ hasText: /STAFF Number1\b|Regional One/ }).count()),
    'Special Shift: only the Special Shift staff (100 Special Shift)', ssTxt);
  ok(await p.evaluate(() => localStorage.getItem('kpi_region_view_v1')) === 'SS', 'Special Shift is remembered too');
  const ssPct = pctOf(await gridRow('SHIFT Person'));
  ok(ssInPP && ssPct === ssInPP, 'Special Shift follows the Phnom Penh KPI: the same target % as in the Phnom Penh view (' + ssInPP + ' / ' + ssPct + ')');
  await regionTabs.nth(0).click(); await sleep(800);

  // ---- (3 Dec 2026) scrolled down: All / Phnom Penh / Regional float bottom-right with By Points / Task Count
  const floatBox = p.locator('[data-kpi-floating-switches]');
  ok(await floatBox.count() === 0, 'floating switches hidden at the top of the page');
  await p.evaluate(() => { const els = [document.scrollingElement, ...document.querySelectorAll('main, main *')]; els.forEach((e) => { if (e && e.scrollHeight > e.clientHeight + 50) e.scrollTop = e.scrollHeight; }); });
  await sleep(900);
  const floatRegion = p.locator('[aria-label="KPI region quick switch"] [role=tab]');
  ok(await floatBox.count() === 1 && await floatRegion.count() === 4 && await p.locator('[aria-label="KPI metric mode quick switch"] [role=tab]').count() === 2,
    'scrolled down: All / Phnom Penh / Regional and By Points / Task Count float bottom-right');
  const fb = await floatBox.boundingBox().catch(() => null);
  ok(fb && fb.x + fb.width > 1500 && fb.y + fb.height > 900, 'floating switches sit bottom-right', fb);
  await floatRegion.nth(2).click(); await sleep(1200);
  ok(await floatRegion.nth(2).getAttribute('aria-selected') === 'true' && await regionTabs.nth(2).getAttribute('aria-selected') === 'true'
    && await p.locator('main tbody tr').filter({ hasText: 'STAFF Number1' }).count() === 0, 'floating Regional: page shows Regional staff only, top switch follows');
  await floatRegion.nth(0).click(); await sleep(1000);
  ok(await regionTabs.nth(0).getAttribute('aria-selected') === 'true', 'floating All: back to All');
  // the period button floats too; its menu opens upward there; the button is plain white (no green)
  const floatPeriod = p.locator('[data-kpi-period="float"] button[aria-label="Period and custom date filter"]');
  ok(await floatPeriod.count() === 1 && /This month/i.test(await floatPeriod.innerText()), 'floating period button ("This month")');
  const bg = await floatPeriod.evaluate((e) => getComputedStyle(e).backgroundColor);
  ok(bg === 'rgb(255, 255, 255)', 'period button: plain white', bg);
  await floatPeriod.click(); await sleep(500);
  const dlg = p.locator('[data-kpi-period="float"] [role=dialog]');
  const db = await dlg.boundingBox().catch(() => null), pb = await floatPeriod.boundingBox();
  ok(db && pb && db.y + db.height <= pb.y + 2 && db.y >= 0, 'floating period menu opens upward, on screen', { db, pb });
  ok(await p.locator('[data-kpi-period="hero"] [role=dialog]').count() === 0, 'only the floating menu opens (not the header one)');
  await dlg.getByRole('button', { name: /^Last month/i }).first().click().catch(() => {}); await sleep(1200);
  ok(/Last month/i.test(await floatPeriod.innerText()) && /Last month/i.test(await p.locator('[data-kpi-period="hero"]').innerText()), 'floating menu: Last month chosen, header follows');
  ok(await dlg.count() === 0, 'menu closes after choosing');
  await floatPeriod.click(); await sleep(300); await dlg.getByRole('button', { name: /^This month/i }).first().click().catch(() => {}); await sleep(1000);
  await p.evaluate(() => { const els = [document.scrollingElement, ...document.querySelectorAll('main, main *')]; els.forEach((e) => { if (e) e.scrollTop = 0; }); }); await sleep(600);

  // ---- Settings -> KPI: Regional points and targets
  await p.locator('aside, nav').getByText('Settings', { exact: true }).first().click(); await sleep(1500);
  await p.getByText('KPI Points & Rules').first().click().catch(() => {}); await sleep(1500);
  // (03 Dec 2026) one region at a time: Phnom Penh first (its points and targets only), then the Regional tab
  ok(await p.locator('[data-kpi-region-tab="PP"]').getAttribute('aria-selected') === 'true' && await p.locator('[data-kpi-regional-points]').count() === 0
    && await p.locator('[data-kpi-pp-targets]').count() === 1 && await p.locator('[data-kpi-regional-targets]').count() === 0, 'KPI settings: Phnom Penh tab first - Phnom Penh points and targets only');
  await p.locator('[data-kpi-region-tab="REG"]').click(); await sleep(500);
  ok(await p.locator('input[aria-label^="Points for"]').count() === 0 && await p.locator('[data-kpi-pp-targets]').count() === 0, 'Regional tab: Regional points and targets only');
  const regInput = p.locator('[data-kpi-regional-points="KHQR_INSTALL"]');
  ok(await regInput.count() === 1 && await regInput.inputValue() === '3', 'KPI Point Matrix: "Regional Point" column (KHQR install 3)');
  ok(await p.locator('[data-kpi-regional-points="POS_INSTALL"]').inputValue() === '' && await p.locator('[data-kpi-regional-points="POS_INSTALL"]').getAttribute('placeholder') === '5', 'empty Regional point = the same as Phnom Penh (shown as a hint)');
  await regInput.fill('4');
  await p.locator('tr').filter({ has: regInput }).getByRole('button', { name: /Save/ }).click(); await sleep(1000);
  const rc = calls.filter((c) => c[0] === 'rule').pop();
  ok(rc && rc[1].code === 'KHQR_INSTALL' && rc[1].points_regional === 4 && rc[1].points === 1, 'Save: kpi_save_rule with points_regional 4 (Phnom Penh 1 unchanged)', rc && rc[1]);
  await p.locator('[data-kpi-regional-points="KHQR_INSTALL"]').fill(''); await p.locator('tr').filter({ has: p.locator('[data-kpi-regional-points="KHQR_INSTALL"]') }).getByRole('button', { name: /Save/ }).click(); await sleep(1000);
  const rc2 = calls.filter((c) => c[0] === 'rule').pop();
  ok(rc2 && rc2[1].points_regional === null, 'emptied: saved as "the same as Phnom Penh" (null)', rc2 && rc2[1]);
  const regTarget = p.locator('[data-kpi-regional-target="staffMonthlyTarget"]');
  ok(await regTarget.count() === 1 && await regTarget.inputValue() === '90', 'Regional targets: staff monthly 90 shown');
  await p.locator('[data-kpi-regional-target="staffDailyTarget"]').fill('4'); await sleep(200);
  await p.getByRole('button', { name: /Save Targets|Save targets|Save KPI Targets/i }).first().click().catch(() => {}); await sleep(1200);
  const tc = calls.filter((c) => c[0] === 'targets').pop();
  ok(tc && tc[1].reg_staff_daily_target === 4 && tc[1].reg_staff_monthly_target === 90, 'Save targets: Regional daily 4 and monthly 90 sent (kpi_save_targets reg_*)', tc && tc[1]);

  // ---- Staff Directory -> Merchant Visit Staff
  await p.locator('aside').first().getByRole('button', { name: /Staff Directory/ }).first().click(); await sleep(2000);
  const sec = p.locator('[data-mv-staff]');
  await sec.scrollIntoViewIfNeeded().catch(() => {});
  ok(await sec.isVisible() && await sec.locator('[data-mv-staff-row]').count() === 5, 'Staff Directory: Merchant Visit Staff list (5 staff)');
  const tabs = sec.locator('[role=tab]');
  ok(/Phnom Penh\s*2/.test(await tabs.nth(1).innerText()) && /Regional\s*3/.test(await tabs.nth(2).innerText()), 'counts: Phnom Penh 2, Regional 3');
  await tabs.nth(2).click(); await sleep(400);
  ok(await sec.locator('[data-mv-staff-row]').count() === 3, 'Regional tab: 3 staff');
  const idleBranch = await sec.locator('[data-mv-staff-row="30003"] td').nth(3).innerText().catch(() => '');
  ok((idleBranch.match(/201/g) || []).length === 1 && /Siem Reap Branch/.test(idleBranch), 'Regional branch: the code once and the portal branch name', idleBranch);
  ok(/Zone-Lead/.test(await sec.locator('[data-mv-staff-row="30002"]').innerText()), 'Access shown (Zone-Lead)');
  await sec.locator('[data-mv-staff-sync]').click(); await sleep(800);
  ok(calls.some((c) => c[0] === 'sync') && /Waiting for the app/.test(await sec.innerText()), 'Sync from Merchant Visit: requested, waiting for the app');
  ok(!/PIN|Telegram ID/i.test(await sec.locator('table').innerText()), 'no PIN or Telegram ID shown');
  // (03 Dec 2026) the app's check-in (Merchant Visit 4.12.1) and a problem it reported
  mvState = Object.assign({}, mvState, { last_poll_at: new Date().toISOString(), last_poll: { version: '4.12.1 (3 Dec 2026)', staff: 3, error: 'HTTP 500: boom' } });
  await p.locator('aside').first().getByRole('button', { name: /Staff Directory/ }).first().click(); await sleep(300);
  await p.evaluate(() => { try { localStorage.removeItem('mv_staff_v1'); } catch (e) { /* */ } });
  await p.reload(); await sleep(2500);
  await p.locator('aside').first().getByRole('button', { name: /Staff Directory/ }).first().click().catch(() => {}); await sleep(2000);
  const sec2 = p.locator('[data-mv-staff]'); await sec2.scrollIntoViewIfNeeded().catch(() => {});
  ok(/App checked in:.*\(4\.12\.1\)/.test(await sec2.locator('[data-mv-staff-checkin]').innerText().catch(() => '')), 'the app check-in is shown with its version');
  ok(/reported a problem.*HTTP 500: boom/.test(await sec2.locator('[data-mv-staff-app-error]').innerText().catch(() => '')), 'a problem the app reported is shown');

  // ---- Stock Requests: Delete (Super Admin)
  await p.locator('aside').first().getByText('Stock Requests', { exact: true }).click(); await sleep(1800);
  const firstReq = 'REQ-20261202-DEL001';
  await p.locator('main tbody tr', { hasText: 'DEL001' }).getByRole('button', { name: 'Manage' }).first().click().catch(() => {}); await sleep(1200);
  const del = p.locator('[data-req-delete]');
  ok(await del.count() === 1, 'request details: Delete button (Super Admin)');
  if (await del.count()) {
    await del.click(); await sleep(600);
    ok(/Delete Stock (Request|Return)/.test(await p.locator('body').innerText()), 'a confirmation opens');
    await p.locator('[data-req-delete-confirm]').click(); await sleep(1200);
    const dc = calls.find((c) => c[0] === 'req_delete');
    ok(dc && dc[1].ids.length === 1 && dc[1].ids[0] === firstReq, 'admin_delete_requisitions called for this request', dc && dc[1]);
    ok(/deleted/i.test(await p.locator('body').innerText()), 'a message confirms it');
  }
  ok(errs.length === 0, 'no page errors ' + errs.slice(0, 3).join(' | '));
  await b.close(); console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
