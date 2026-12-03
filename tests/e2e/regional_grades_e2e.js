// (3 Dec 2026) Regional KPI grades A / B / C, against the stand-in Supabase API (never touches live data):
//  * KPI Performance: each Regional staff member shows their own grade (no grade -> the default) and is measured
//    against that grade's target; two staff of one branch can have different grades
//  * Settings -> KPI -> Regional: the three grades (rename, daily / monthly target) and the default grade; no branch
//    list (grades are set per staff in Staff Directory); Save sends kpi_save_regional_grades
//  * Staff Directory -> Merchant Visit Staff: KPI Grade column; a Super Admin sets / clears a grade, filters by grade
//    and gives all staff shown a grade (kpi_set_staff_grades)
// Run against a built dist/ (stand-in URL) served on 127.0.0.1:8500 (node tests/e2e/serve-dist.cjs).
const S = require('./lib/standin.js');
const { chromium, B, sleep } = S;
let fails = 0; const ok = (c, m, x) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (!c && x !== undefined ? ' ' + JSON.stringify(x).slice(0, 400) : '')); if (!c) fails++; };
const IGNORE = /WebSocket connection to .*realtime|Failed to load resource|ERR_TUNNEL|net::ERR/;
const calls = [];
const rules = [
  { code: 'KHQR_INSTALL', category: 'KHQR', sub_category: 'KHQR New Installation', description: '', points: 1, points_regional: 3, unit: 'per QR', active: true, is_system: true, sort_order: 10 },
];
const grade = (id, name, d, m) => ({ id, name, staff_daily_target: d, staff_weekly_target: d * 5, staff_monthly_target: m, staff_quarterly_target: m * 3 });
const targets = {
  staff_monthly_target: 110, staff_daily_target: 5, branch_monthly_target: 550, branch_daily_target: 25,
  reg_staff_monthly_target: 500, reg_staff_daily_target: 25, work_days_in_month: 22, holiday_days_count: 0, exclude_holidays: true, working_days_mode: 'mon_fri',
  reg_grades: {
    grades: [grade('A', 'Prime Province', 25, 500), grade('B', 'Suburb', 20, 400), grade('C', 'Rural', 2, 30)],
    staff: { 30001: 'C' },
    default: 'A',
  },
};
const row = (id, name, br, n) => ({ staff_id: id, staff_name: name, branch_id: br, branch_name: 'Branch ' + br, khqr_install: n, khqr_replace: 0, khqr_materials: 0,
  pos_install: 0, pos_replace: 0, pos_battery: 0, sb_install: 0, sb_replace: 0, sb_maint: 0, sb_return: 0, cc_primary: 0, cc_supp: 0, extra: {} });
const staffRows = [row('20001', 'STAFF Number1', '101', 10), row('30001', 'Regional One', '201', 10), row('30002', 'Regional Two', '202', 10), row('30003', 'Regional Three', '201', 10)];
const mvStaff = [
  { staff_id: '20001', name: 'STAFF Number1', branch_text: '101 Branch', branch_id: '101', supervisor: '', region: 'Phnom Penh', active: true, manager: false, zone_lead: false, in_sheet: true },
  { staff_id: '30001', name: 'Regional One', branch_text: '201-Siem Reap Provincial Branch', branch_id: '201', supervisor: '', region: 'Regional', active: true, manager: false, zone_lead: false, in_sheet: true },
  { staff_id: '30002', name: 'Regional Two', branch_text: '202-Ratanakiri Provincial Branch', branch_id: '202', supervisor: '', region: 'Regional', active: true, manager: false, zone_lead: false, in_sheet: true },
  { staff_id: '30003', name: 'Regional Three', branch_text: '201-Siem Reap Provincial Branch', branch_id: '201', supervisor: '', region: 'Regional', active: true, manager: false, zone_lead: false, in_sheet: true },
];
const mvState = { requested_at: null, requested_by: null, last_sync_at: '2026-12-03T01:00:00Z', last_count: 4, last_regional: 3, last_result: { added: 3, changed: 0, removed: 0 } };
const json = (route, code, o) => route.fulfill({ status: code, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range' }, body: JSON.stringify(o) });
const summary = () => ({ rules, targets, staff: staffRows, daily: [], weekly: [], quarterly: [], monthly: [], monthly_staff: [], daily_staff: [], daily_branch: [] });
async function api(route) {
  const req = route.request(), url = new URL(req.url()), path = url.pathname, body = req.postData() ? JSON.parse(req.postData()) : null;
  if (/rpc\/kpi_dashboard_summary(_lite)?$/.test(path)) return json(route, 200, summary());
  if (/rpc\/kpi_dashboard_staff_slice(_lite)?$/.test(path)) return json(route, 200, { rules, targets, staff: staffRows });
  if (path === '/rest/v1/rpc/kpi_get_settings_fast') return json(route, 200, { rules, targets });
  if (path === '/rest/v1/kpi_point_rules') return json(route, 200, rules);
  if (path === '/rest/v1/rpc/kpi_save_regional_grades') {
    calls.push(['grades', body.p]);
    const def = body.p.grades.find((g) => g.id === body.p.default);
    Object.assign(targets, { reg_grades: { grades: body.p.grades, staff: targets.reg_grades.staff, default: body.p.default }, reg_staff_daily_target: def.staff_daily_target, reg_staff_monthly_target: def.staff_monthly_target });
    return json(route, 200, targets);
  }
  if (path === '/rest/v1/rpc/kpi_set_staff_grades') {
    calls.push(['staff', body.p]);
    const st = { ...targets.reg_grades.staff };
    body.p.staff_ids.forEach((id) => { const k = String(id).trim().toLowerCase(); if (body.p.grade) st[k] = body.p.grade; else delete st[k]; });
    targets.reg_grades = { ...targets.reg_grades, staff: st };
    return json(route, 200, targets);
  }
  if (path === '/rest/v1/rpc/kpi_save_targets') { calls.push(['targets', body.p]); Object.assign(targets, body.p); return json(route, 200, targets); }
  if (path === '/rest/v1/rpc/mv_staff_list') return json(route, 200, { staff: mvStaff, state: mvState });
  if (path === '/rest/v1/branches' && req.method() === 'GET') {
    return json(route, 200, S.BR.map((id) => ({ id, code: id, name: id === '100' ? 'Head Office' : 'Branch ' + id, region: 'Phnom Penh' }))
      .concat([{ id: '201', code: '201', name: 'Siem Reap Branch', region: 'Provincial' }, { id: '202', code: '202', name: 'Ratanakiri Branch', region: 'Provincial' }]));
  }
  return S.api(route);
}
(async () => {
  const b = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const shots = process.env.SHOT_DIR || '';   // optional: pictures of the grades card
  const ctx = await b.newContext({ viewport: { width: 1600, height: 1000 }, ...(shots ? { deviceScaleFactor: 2 } : {}) }); await ctx.route(B + '/**', api);
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !IGNORE.test(m.text())) errs.push(m.text()); });
  await p.goto('http://127.0.0.1:' + (process.env.DIST_PORT || '8500') + '/index.html');
  await p.waitForSelector('#empId', { state: 'visible' }); await p.fill('#empId', '8986'); await p.fill('#pw', 'Secret123'); await p.click('button[type=submit]');
  await p.waitForFunction(() => /Dashboard/.test(document.body.innerText), null, { timeout: 30000 }); await sleep(1500);

  // ---- KPI Performance: the grade of each Regional staff member
  await p.locator('aside, nav').getByText('KPI Performance', { exact: true }).first().click();
  await p.waitForFunction(() => /Regional One/.test(document.querySelector('main')?.innerText || ''), null, { timeout: 30000 }).catch(() => {}); await sleep(1500);
  const staffRow = (name) => p.locator('main tbody tr').filter({ hasText: name }).first();
  ok(await staffRow('Regional One').locator('[data-kpi-staff-grade="C"]').count() === 1, 'Regional One (graded C): grade C badge');
  ok(await staffRow('Regional Two').locator('[data-kpi-staff-grade="A"]').count() === 1, 'Regional Two (no grade): the default grade A');
  ok(await staffRow('Regional Three').locator('[data-kpi-staff-grade="A"]').count() === 1, 'Regional Three (same branch as Regional One, no grade): A - the grade is per staff, not per branch');
  ok(await staffRow('STAFF Number1').locator('[data-kpi-staff-grade]').count() === 0, 'Phnom Penh staff: no grade');
  const title = await staffRow('Regional One').locator('[data-kpi-staff-grade]').getAttribute('title').catch(() => '');
  ok(/Rural/.test(title || ''), 'the badge names the grade (Rural)', title);
  // the staff CSV: Regional One 10 KHQR x 3 Regional pts = 30 pts against the Rural target 30 = 100 %
  const dl = p.waitForEvent('download', { timeout: 15000 }).catch(() => null);
  await p.locator('button[title="Export KPI Performance by Staff to CSV"]').first().click().catch(() => {});
  const file = await dl;
  const csv = file ? require('fs').readFileSync(await file.path(), 'utf8').replace(/^\uFEFF/, '') : '';
  const lines = csv.split(/\r?\n/).filter(Boolean).map((l) => l.split(',').map((c) => c.replace(/^"|"$/g, '')));
  const head = lines[0] || [];
  const col = (r, name) => (r || [])[head.indexOf(name)];
  const one = lines.find((r) => r.includes('Regional One'));
  const pp = lines.find((r) => r.includes('STAFF Number1'));
  ok(head.includes('Regional Grade') && col(one, 'Regional Grade') === 'Rural' && col(pp, 'Regional Grade') === '', 'staff CSV: "Regional Grade" column (Regional One: Rural; Phnom Penh: empty)', { head, one });
  ok(col(one, 'Total KPI Points') === '30' && col(one, 'Achievement %') === '100%', 'Regional One: 30 pts against the Rural target 30 = 100 %', one);
  const three = lines.find((r) => r.includes('Regional Three'));
  ok(col(three, 'Regional Grade') === 'Prime Province', 'Regional Three (same branch as Regional One): its own grade, Prime Province', three);

  // ---- Settings -> KPI -> Regional: the grades card (names, targets, default; no branch list)
  await p.locator('aside, nav').getByText('Settings', { exact: true }).first().click(); await sleep(1500);
  await p.getByText('KPI Points & Rules').first().click().catch(() => {}); await sleep(1500);
  await p.locator('[data-kpi-region-tab="REG"]').click(); await sleep(600);
  const card = p.locator('[data-kpi-regional-grades]');
  ok(await card.count() === 1 && await card.locator('[data-kpi-grade]').count() === 3, 'Regional tab: the Regional KPI grades card with 3 grades');
  ok(await p.locator('[data-kpi-regional-targets]').count() === 0, 'the old single Regional target boxes are gone');
  ok(await p.locator('[data-kpi-grade-branches], [data-kpi-grade-branch]').count() === 0, 'no branch list: grades are set per staff member');
  ok(/Staff Directory/.test(await p.locator('[data-kpi-grade-where]').innerText()), 'the card says the staff grades are set in Staff Directory');
  ok(await p.locator('[data-kpi-grade-name="A"]').inputValue() === 'Prime Province' && await p.locator('[data-kpi-grade-target="C-daily"]').inputValue() === '2', 'grade names and targets shown (A Prime Province, C 2 pts/day)');
  ok(/^\s*1\s*staff/.test(await p.locator('[data-kpi-grade-count="C"]').innerText()), 'grade C: 1 staff', await p.locator('[data-kpi-grade-count="C"]').innerText());
  ok(/0\s*staff\s*\+ 2 by default/.test(await p.locator('[data-kpi-grade-count="A"]').innerText()), 'default grade A: 0 staff + 2 by default', await p.locator('[data-kpi-grade-count="A"]').innerText());
  ok(await p.locator('[data-kpi-grades-save]').isDisabled(), 'Save grades: off until something changes');
  if (shots) { await p.locator('[role=status], [data-toast]').first().waitFor({ state: 'hidden', timeout: 8000 }).catch(() => {}); await sleep(5000); await card.scrollIntoViewIfNeeded(); await sleep(400); await p.locator('section[aria-label^="KPI Target Points"]').screenshot({ path: shots + '/regional-grades-settings.png' }); }

  // rename all three grades, change C's daily target (the monthly follows), default C
  ok(await p.locator('[data-kpi-grade-name]').count() === 3 && await p.locator('[data-kpi-grade-name="A"]').isEditable(), 'all three grade names are editable boxes');
  await p.locator('[data-kpi-grade-name="A"]').fill('Prime Province Plus');
  await p.locator('[data-kpi-grade-name="B"]').fill('Suburb Plus');
  await p.locator('[data-kpi-grade-name="C"]').fill('Remote Rural');
  ok(/Prime Province Plus/.test(await p.locator('[data-kpi-grade-default="A"]').innerText()) && /Remote Rural/.test(await p.locator('[data-kpi-grade-default="C"]').innerText()),
    'the new names show at once (default-grade choice)');
  await p.locator('[data-kpi-grade-target="C-daily"]').fill('18');
  const cMonthly = await p.locator('[data-kpi-grade-target="C-monthly"]').inputValue();
  ok(cMonthly === String(18 * 22), 'C monthly follows the daily target x 22 work days', cMonthly);
  await p.locator('[data-kpi-grade-default="C"]').click();
  ok(await p.locator('[data-kpi-grades-dirty]').count() === 1, '"Unsaved changes" shown');

  // duplicate names are refused before sending
  await p.locator('[data-kpi-grade-name="C"]').fill('suburb plus');
  await p.locator('[data-kpi-grades-save]').click(); await sleep(500);
  ok(!calls.some((c) => c[0] === 'grades') && /own name/.test(await p.locator('body').innerText()), 'two grades with one name: not saved, a message says why');
  await p.locator('[data-kpi-grade-name="C"]').fill('Remote Rural');

  await p.locator('[data-kpi-grades-save]').click(); await sleep(1200);
  const gc = calls.filter((c) => c[0] === 'grades').pop();
  const g = gc && gc[1];
  ok(g && g.grades.length === 3 && g.grades[0].name === 'Prime Province Plus' && g.grades[1].name === 'Suburb Plus' && g.grades[2].name === 'Remote Rural' && g.grades[2].staff_daily_target === 18 && g.grades[2].staff_monthly_target === 396
    && g.default === 'C' && !('branches' in g) && !('staff' in g), 'Save: kpi_save_regional_grades with the 3 new names, targets and default (no staff list: kept on the server)', g);
  ok(await p.locator('[data-kpi-grades-dirty]').count() === 0 && /Saved Regional grades/.test(await p.locator('body').innerText()), 'saved: a message, no unsaved changes left');
  ok(/Prime Province Plus\s*25 pts\/day/.test(await p.locator('main').innerText()) && /Remote Rural\s*18 pts\/day/.test(await p.locator('main').innerText()), 'the target line shows the grades by their new names');
  await p.locator('[data-kpi-region-tab="PP"]').click(); await sleep(300); await p.locator('[data-kpi-region-tab="REG"]').click(); await sleep(400);
  ok(await p.locator('[data-kpi-grade-name="A"]').inputValue() === 'Prime Province Plus' && await p.locator('[data-kpi-grade-name="C"]').inputValue() === 'Remote Rural', 'the saved names are kept');

  // ---- Staff Directory -> Merchant Visit Staff: KPI Grade per staff member
  await p.locator('aside, nav').getByText('Staff Directory', { exact: true }).first().click();
  await p.waitForSelector('[data-mv-staff-row="30001"]', { timeout: 20000 }).catch(() => {}); await sleep(800);
  const sec = p.locator('[data-mv-staff]');
  ok(/KPI Grade/i.test(await sec.locator('thead').innerText()), 'Merchant Visit Staff: a "KPI Grade" column');
  ok(await p.locator('[data-mv-grade-pick="30001-C"]').getAttribute('aria-checked') === 'true', 'Regional One: C picked');
  ok(/Remote Rural/.test(await p.locator('[data-mv-grade-name="30001"]').innerText()), 'Regional One: grade name Remote Rural');
  ok(/Default · Remote Rural/.test(await p.locator('[data-mv-grade-name="30002"]').innerText()), 'Regional Two (no grade): "Default · Remote Rural" (the default is now C)');
  ok(await p.locator('[data-mv-grade-pick^="20001-"]').count() === 0 && /—/.test(await p.locator('[data-mv-grade-cell="20001"]').innerText()), 'Phnom Penh staff: no grade picker');
  // set Regional Two -> B
  await p.locator('[data-mv-grade-pick="30002-B"]').click(); await sleep(900);
  let sc = calls.filter((c) => c[0] === 'staff').pop();
  ok(sc && JSON.stringify(sc[1]) === JSON.stringify({ staff_ids: ['30002'], grade: 'B' }), 'click B: kpi_set_staff_grades {30002, B}', sc && sc[1]);
  ok(await p.locator('[data-mv-grade-pick="30002-B"]').getAttribute('aria-checked') === 'true' && /Suburb Plus/.test(await p.locator('[data-mv-grade-name="30002"]').innerText()) && /Suburb Plus/.test(await p.locator('body').innerText()),
    'Regional Two now B · Suburb Plus (and a message)');
  // click Regional One's C again: cleared (default grade)
  await p.locator('[data-mv-grade-pick="30001-C"]').click(); await sleep(900);
  sc = calls.filter((c) => c[0] === 'staff').pop();
  ok(sc && sc[1].grade === null && sc[1].staff_ids[0] === '30001' && /Default/.test(await p.locator('[data-mv-grade-name="30001"]').innerText()), 'click the picked grade again: cleared, the default grade applies');
  // filter by grade
  await p.locator('[data-mv-grade-filter="B"]').click(); await sleep(300);
  ok(await sec.locator('[data-mv-staff-row]').count() === 1 && await p.locator('[data-mv-staff-row="30002"]').count() === 1, 'filter B: only Regional Two');
  // all staff shown with no grade -> A
  await p.locator('[data-mv-grade-filter="NONE"]').click(); await sleep(300);
  ok(await sec.locator('[data-mv-staff-row]').count() === 2, 'filter Default: Regional One and Three');
  if (shots) { await sleep(4000); await sec.screenshot({ path: shots + '/regional-grades-staff-directory.png' }); }
  p.once('dialog', (d) => d.accept());
  await p.locator('[data-mv-grade-bulk="A"]').click(); await sleep(1000);
  sc = calls.filter((c) => c[0] === 'staff').pop();
  ok(sc && sc[1].grade === 'A' && [...sc[1].staff_ids].sort().join(',') === '30001,30003', 'Set 2 shown to A: kpi_set_staff_grades {30001, 30003, A}', sc && sc[1]);
  await p.locator('[data-mv-grade-filter="ALL"]').click(); await sleep(300);
  ok(await p.locator('[data-mv-grade-pick="30003-A"]').getAttribute('aria-checked') === 'true', 'Regional Three: now A');

  // ---- back on KPI Performance: the staff grades set in Staff Directory
  await p.locator('aside, nav').getByText('KPI Performance', { exact: true }).first().click(); await sleep(2500);
  ok(await staffRow('Regional Two').locator('[data-kpi-staff-grade="B"]').count() === 1 && await staffRow('Regional One').locator('[data-kpi-staff-grade="A"]').count() === 1,
    'KPI Performance follows Staff Directory (Regional Two: B, Regional One: A)');
  ok(/Suburb Plus/.test(await staffRow('Regional Two').locator('[data-kpi-staff-grade]').getAttribute('title') || ''), 'the KPI badge uses the new name (Suburb Plus)');
  if (shots) await p.locator('main table').first().screenshot({ path: shots + '/regional-grades-kpi.png' });

  ok(errs.length === 0, 'no page errors ' + errs.slice(0, 3).join(' | '));
  await b.close(); console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
