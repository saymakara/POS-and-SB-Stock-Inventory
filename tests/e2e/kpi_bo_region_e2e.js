// Back Office KPI kept apart for Phnom Penh and Regional (5 Dec 2026), by the portal user type (Staff Accounts -> User type).
// Stand-in Supabase API only - never live data. Run against a built dist/ on 127.0.0.1:8500 (node tests/e2e/serve-dist.cjs).
const S = require('./lib/standin.js');
const { chromium, B, sleep } = S;
let fails = 0; const ok = (c, m, info) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c || info === undefined ? '' : '  -> ' + JSON.stringify(info))); if (!c) fails++; };
const IGNORE = /WebSocket connection to .*realtime|Failed to load resource|ERR_TUNNEL|net::ERR/;
const rule = (code, category, sub, points, extra) => Object.assign({ code, category, sub_category: sub, description: sub, points, points_regional: null, unit: 'per task', active: true, is_system: false, sort_order: 200 }, extra || {});
let rules = [
  rule('POS_INSTALL', 'POS Terminal', 'POS New Installation', 5, { points_regional: 6, sort_order: 10 }),
  rule('MV_HO_SUMMARY_MEETING_MINUTE', 'Other', 'Summary meeting minute', 3),
  rule('MV_HO_REG_STOCK_COUNT', 'Other', 'Regional stock count', 2),
];
let myType = 'Phnom Penh';
const accType = { '8986': 'Phnom Penh' };
// every stand-in account carries a User type (as after the SQL of 5 Dec 2026)
const setTypes = () => { Object.values(S.USERS).forEach((u) => { u.profile.kpi_region = accType[u.profile.emp_id] || 'Phnom Penh'; }); (S.STAFF || []).forEach((x) => { x.kpi_region = accType[x.emp_id] || 'Phnom Penh'; }); };
setTypes();
const calls = [];
const json = (route, code, o) => route.fulfill({ status: code, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range' }, body: JSON.stringify(o) });
async function api(route) {
  const req = route.request(), url = new URL(req.url()), path = url.pathname, body = req.postData() ? JSON.parse(req.postData()) : null;
  if (/_lite$/.test(path)) return json(route, 404, { code: 'PGRST202', message: 'not in the stand-in' });
  if (path === '/rest/v1/rpc/kpi_dashboard_summary' || path === '/rest/v1/rpc/kpi_dashboard_staff_slice')
    return json(route, 200, { rules, targets: { staff_daily_target: 10, staff_monthly_target: 200 }, staff: [], daily: [], weekly: [], monthly: [], quarterly: [], monthly_staff: [], daily_branch: [], daily_staff: [] });
  if (path === '/rest/v1/rpc/kpi_get_settings_fast') return json(route, 200, { rules, targets: {} });
  if (path === '/rest/v1/kpi_point_rules') return json(route, 200, rules);
  if (path === '/rest/v1/rpc/kpi_save_rule') {
    calls.push(['save', body.p]);
    const r = Object.assign({ is_system: false, points_regional: null }, body.p); rules = rules.filter((x) => x.code !== r.code).concat([r]); return json(route, 200, r);
  }
  // the server returns only my type's tasks; the stand-in returns ALL of them, so the page's own filter is checked too
  if (path === '/rest/v1/rpc/ho_support_setup') return json(route, 200, {
    me: { staff_id: '8986', name: 'SAY Chanmakara', in_kpi: true, days: 7, region: myType },
    tasks: rules.filter((r) => /^MV_HO_/.test(r.code)).map((r) => ({ code: r.code, name: r.sub_category, points: r.points, active: r.active })),
    staff: [{ staff_id: '8986', name: 'SAY Chanmakara', branch: '' }] });
  if (path === '/rest/v1/rpc/ho_entry_list') return json(route, 200, { entries: [] });
  if (path === '/rest/v1/rpc/admin_save_staff') {
    calls.push(['staff_save', body.p]);
    return json(route, 200, { user_id: 'u-sa', emp_id: body.p.emp_id, name: body.p.name, role: body.p.role, branch_id: body.p.branch_id, active: true, must_change_password: false, kpi_region: accType[body.p.emp_id] || 'Phnom Penh', updated_at: '2026-12-05T00:00:00Z' });
  }
  if (path === '/rest/v1/rpc/admin_set_user_type') {
    calls.push(['type', body.p]); accType[body.p.emp_id] = body.p.kpi_region; setTypes();
    return json(route, 200, { user_id: 'u-sa', emp_id: body.p.emp_id, name: 'SAY Chanmakara', role: 'SUPER_ADMIN', branch_id: '100', active: true, must_change_password: false, kpi_region: body.p.kpi_region, updated_at: '2026-12-05T00:00:00Z' });
  }
  return S.api(route);
}
(async () => {
  const b = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.route(B + '/**', api);
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !IGNORE.test(m.text())) errs.push(m.text()); });
  const text = () => p.evaluate(() => document.body.innerText);
  await p.goto('http://127.0.0.1:' + (process.env.DIST_PORT || '8500') + '/index.html');
  await p.waitForSelector('#empId', { state: 'visible' }); await p.fill('#empId', '8986'); await p.fill('#pw', 'Secret123'); await p.click('button[type=submit]');
  await p.waitForFunction(() => /Dashboard/.test(document.body.innerText), null, { timeout: 30000 }); await sleep(1000);
  const side = (t) => p.locator('aside, nav').getByText(t, { exact: true }).first().click();

  // ---- My Daily KPI: a Phnom Penh user
  await side('My Daily KPI'); await p.waitForSelector('[data-bo-tasks]', { timeout: 20000 });
  ok(await p.locator('[data-bo-region="PP"]').count() === 1 && /Phnom Penh.*Your user type/.test(await p.locator('[data-bo-region]').innerText()), 'My Daily KPI shows the user type: Phnom Penh');
  ok(await p.locator('[data-bo-task="MV_HO_SUMMARY_MEETING_MINUTE"]').count() === 1 && await p.locator('[data-bo-task="MV_HO_REG_STOCK_COUNT"]').count() === 0,
    'Phnom Penh user: only the Phnom Penh Back Office task (the Regional one is not listed)');

  // ---- Settings -> KPI Points & Rules
  await side('Settings'); await sleep(1500);
  await p.getByText('KPI Points & Rules').first().click().catch(() => {}); await sleep(1500);
  const matrix = () => p.locator('table').filter({ hasText: 'POS New Installation' }).first().innerText();
  let t = await matrix();
  ok(/Summary meeting minute/.test(t) && !/Regional stock count/.test(t) && /POS New Installation/.test(t), 'Phnom Penh tab: Phnom Penh Back Office task + shared tasks; no Regional Back Office task');
  await p.locator('[data-kpi-region-tab="REG"]').click(); await sleep(600);
  t = await matrix();
  ok(/Regional stock count/.test(t) && !/Summary meeting minute/.test(t) && /POS New Installation/.test(t), 'Regional tab: Regional Back Office task + shared tasks; no Phnom Penh Back Office task');
  ok(await p.locator('[aria-label="Points for Regional stock count"]').count() === 1 && await p.locator('[data-kpi-regional-points="MV_HO_REG_STOCK_COUNT"]').count() === 0,
    'a Regional Back Office task edits its own points (not a Regional override of Phnom Penh points)');
  ok(await p.locator('[data-kpi-regional-points="POS_INSTALL"]').count() === 1, 'shared tasks still show their Regional points on the Regional tab');
  // add Back Office tasks on the Regional tab
  await p.getByRole('button', { name: /Add KPI Task/ }).click(); await sleep(300);
  await p.locator('[data-kpi-bo-toggle] input').check(); await sleep(300);
  ok(/Back Office task · Regional/.test(await p.locator('[data-kpi-bo-toggle]').innerText()) && await p.locator('[data-kpi-bo-region="REG"]').count() === 1, 'the form says: Back Office task · Regional, for Regional portal users only');
  await p.locator('[aria-label="Task name 1"]').fill('Cash audit'); await p.locator('[aria-label="Points 1"]').fill('1.5');
  await p.locator('[data-kpi-bo-add-row]').click(); await sleep(100);
  await p.locator('[aria-label="Task name 2"]').fill('Summary meeting minute'); await p.locator('[aria-label="Points 2"]').fill('4');
  await sleep(200);
  ok(!/Already/.test(await p.locator('[data-kpi-bo-row-note="1"]').innerText()), 'a Regional task may have the same name as a Phnom Penh one (its own code)');
  await p.locator('[data-kpi-bo-save]').click(); await sleep(1500);
  const saves = calls.filter((c) => c[0] === 'save').map((c) => c[1].code);
  ok(saves.includes('MV_HO_REG_CASH_AUDIT') && saves.includes('MV_HO_REG_SUMMARY_MEETING_MINUTE') && !saves.includes('MV_HO_CASH_AUDIT'), 'saved as Regional tasks: MV_HO_REG_CASH_AUDIT, MV_HO_REG_SUMMARY_MEETING_MINUTE', saves);
  t = await matrix();
  ok(/Cash audit/.test(t), 'the new Regional task is on the Regional tab');
  await p.locator('table').filter({ hasText: 'POS New Installation' }).first().scrollIntoViewIfNeeded(); await p.screenshot({ path: (process.env.SHOT_DIR || '/tmp') + '/bo_region_matrix.png' });
  await p.locator('[data-kpi-region-tab="PP"]').click(); await sleep(600);
  t = await matrix();
  ok(!/Cash audit/.test(t) && (t.match(/Summary meeting minuteBack Office/g) || []).length === 1, 'Phnom Penh tab: the new Regional tasks are not there (one "Summary meeting minute" row: the Phnom Penh one)');
  await p.getByRole('button', { name: /Add KPI Task/ }).click().catch(() => {}); await sleep(300);
  if (!(await p.locator('[data-kpi-bo-batch]').count())) { await p.locator('[data-kpi-bo-toggle] input').check(); await sleep(300); }
  ok(await p.locator('[data-kpi-bo-region="PP"]').count() === 1, 'on the Phnom Penh tab the form adds Phnom Penh tasks');

  // ---- Staff Directory -> Staff accounts: User type
  await p.locator('aside').first().getByRole('button', { name: /Staff Directory/ }).first().click(); await sleep(1800);
  const accTable = p.locator('main table').first();
  const search = p.getByPlaceholder(/search/i).first(); await search.fill('8986'); await sleep(600);
  ok(/PP user/.test(await accTable.locator('tr').filter({ hasText: '8986' }).first().innerText()), 'the accounts list shows the user type (PP user)');
  await accTable.locator('tr').filter({ hasText: '8986' }).first().getByRole('button', { name: 'Edit', exact: true }).click(); await sleep(500);
  const sel = p.locator('[data-account-user-type] select');
  ok(await sel.count() === 1 && await sel.inputValue() === 'Phnom Penh', 'account form: User type (Phnom Penh)');
  await sel.selectOption('Regional');
  await p.getByRole('button', { name: /^Save/ }).first().click(); await sleep(1500);
  const ty = calls.filter((c) => c[0] === 'type').pop();
  ok(ty && ty[1].emp_id === '8986' && ty[1].kpi_region === 'Regional', 'Save: User type Regional (admin_set_user_type)', ty && ty[1]);
  ok(!('kpi_region' in (calls.filter((c) => c[0] === 'staff_save').pop() || [0, {}])[1]), 'the account save itself is unchanged (no new field sent to admin_save_staff)');

  // ---- My Daily KPI: now a Regional user
  myType = 'Regional';
  await side('My Daily KPI'); await p.waitForSelector('[data-bo-region="REG"]', { timeout: 20000 }).catch(() => {});
  ok(await p.locator('[data-bo-region="REG"]').count() === 1, 'My Daily KPI: user type Regional');
  ok(await p.locator('[data-bo-task="MV_HO_REG_STOCK_COUNT"]').count() === 1 && await p.locator('[data-bo-task="MV_HO_REG_CASH_AUDIT"]').count() === 1
    && await p.locator('[data-bo-task="MV_HO_SUMMARY_MEETING_MINUTE"]').count() === 0, 'Regional user: only Regional Back Office tasks (no Phnom Penh one)');
  await sleep(1500); await p.screenshot({ path: (process.env.SHOT_DIR || '/tmp') + '/bo_region_daily.png' });
  ok(!errs.length, 'no page errors', errs.slice(0, 3));
  await b.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASS'); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('HARNESS ' + (e && e.stack || e)); process.exit(1); });
