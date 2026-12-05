// My Daily KPI (5 Dec 2026): the signed-in user sees their own KPI points (today, each day, this month, targets), and
// Settings -> KPI Points & Rules adds MANY Back Office tasks at once. Stand-in Supabase API only - never live data.
// Run against a built dist/ served on 127.0.0.1:8500 (node tests/e2e/serve-dist.cjs).
const S = require('./lib/standin.js');
const { chromium, B, sleep } = S;
let fails = 0; const ok = (c, m, info) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c || info === undefined ? '' : '  -> ' + info)); if (!c) fails++; };
const IGNORE = /WebSocket connection to .*realtime|Failed to load resource|ERR_TUNNEL|net::ERR/;
const pp = (d) => new Date(d.getTime() + 7 * 3600000).toISOString().slice(0, 10);
const today = pp(new Date()), yday = pp(new Date(Date.now() - 86400000));
const rule = (code, category, sub, points, active = true) => ({ code, category, sub_category: sub, description: sub, points, unit: 'per task', active, is_system: false, sort_order: 200 });
let rules = [
  rule('POS_INSTALL', 'POS Terminal', 'POS New Installation', 5),
  rule('MV_HO_REVIEW_STICKER_ACCEPTANCE', 'Other', 'Review sticker acceptance', 2),
  rule('MV_HO_SUMMARY_MEETING_MINUTE', 'Other', 'Summary meeting minute', 1.5),
];
let todayPts = 6, todayTasks = 3, extraReview = 3;
const entries = [
  { batch: 'b1', staff_id: '8986', staff_name: 'SAY Chanmakara', code: 'MV_HO_REVIEW_STICKER_ACCEPTANCE', task: 'Review sticker acceptance', qty: 3, day: today, note: '', recorded_by: 'SAY Chanmakara', at: today + 'T02:00:00Z' },
  { batch: 'b2', staff_id: '8986', staff_name: 'SAY Chanmakara', code: 'MV_HO_SUMMARY_MEETING_MINUTE', task: 'Summary meeting minute', qty: 2, day: yday, note: '', recorded_by: 'SAY Chanmakara', at: yday + 'T02:00:00Z' },
];
const calls = [];
const json = (route, code, o) => route.fulfill({ status: code, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range' }, body: JSON.stringify(o) });
const summary = () => ({
  rules, targets: { staff_daily_target: 10, staff_monthly_target: 200, branch_daily_target: 30, branch_monthly_target: 600 },
  staff: [
    { staff_id: '8986', staff_name: 'SAY Chanmakara', branch_id: '100', branch_name: 'Head Office', pos_install: 2, extra: { MV_HO_REVIEW_STICKER_ACCEPTANCE: extraReview, MV_HO_SUMMARY_MEETING_MINUTE: 2 } },
    { staff_id: '1234', staff_name: 'Other Staff', branch_id: '101', branch_name: 'BKK', pos_install: 9 },
  ],
  daily: [], weekly: [], monthly: [], quarterly: [], monthly_staff: [], daily_branch: [],
  daily_staff: [
    { day: today, staff_id: '8986', staff_name: 'SAY Chanmakara', total_tasks: todayTasks, total_pts: todayPts },
    { day: yday, staff_id: '8986', staff_name: 'SAY Chanmakara', total_tasks: 4, total_pts: 13 },
    { day: today, staff_id: '1234', staff_name: 'Other Staff', total_tasks: 9, total_pts: 45 },
  ],
});
async function api(route) {
  const req = route.request(), path = new URL(req.url()).pathname, body = req.postData() ? JSON.parse(req.postData()) : null;
  if (/_lite$/.test(path)) return json(route, 404, { code: 'PGRST202', message: 'not in the stand-in' }); // use the full reply below
  if (path === '/rest/v1/rpc/kpi_dashboard_summary' || path === '/rest/v1/rpc/kpi_dashboard_staff_slice') { calls.push(['summary']); return json(route, 200, summary()); }
  if (path === '/rest/v1/rpc/kpi_get_settings_fast') return json(route, 200, { rules, targets: {} });
  if (path === '/rest/v1/kpi_point_rules') return json(route, 200, rules);
  if (path === '/rest/v1/rpc/kpi_save_rule') {
    calls.push(['save', body.p]);
    if (/FAIL/.test(body.p.code)) return json(route, 400, { message: 'stand-in refused' });
    const r = Object.assign({ is_system: false }, body.p); rules = rules.filter((x) => x.code !== r.code).concat([r]); return json(route, 200, r);
  }
  if (path === '/rest/v1/rpc/ho_support_setup') return json(route, 200, {
    me: { staff_id: '8986', name: 'SAY Chanmakara', in_kpi: true, days: 7 },
    tasks: rules.filter((r) => /^MV_HO_/.test(r.code)).map((r) => ({ code: r.code, name: r.sub_category, points: r.points, active: r.active })),
    staff: [{ staff_id: '8986', name: 'SAY Chanmakara', branch: '' }] });
  if (path === '/rest/v1/rpc/ho_entry_list') return json(route, 200, { entries });
  if (path === '/rest/v1/rpc/ho_entry_add') {
    calls.push(['add', body.p]);
    entries.unshift({ batch: 'n' + entries.length, staff_id: '8986', staff_name: 'SAY Chanmakara', code: body.p.code, task: rules.find((r) => r.code === body.p.code).sub_category, qty: body.p.qty, day: body.p.date, note: body.p.note, recorded_by: 'SAY Chanmakara', at: new Date().toISOString() });
    if (body.p.code === 'MV_HO_REVIEW_STICKER_ACCEPTANCE' && body.p.date === today) { todayPts += 2 * body.p.qty; todayTasks += body.p.qty; extraReview += body.p.qty; }
    return json(route, 200, { batch: 'n', added: body.p.qty });
  }
  return S.api(route);
}
(async () => {
  const b = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); await ctx.route(B + '/**', api);
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !IGNORE.test(m.text())) errs.push(m.text()); });
  await p.goto('http://127.0.0.1:' + (process.env.DIST_PORT || '8500') + '/index.html');
  await p.waitForSelector('#empId', { state: 'visible' }); await p.fill('#empId', '8986'); await p.fill('#pw', 'Secret123'); await p.click('button[type=submit]');
  await p.waitForFunction(() => /Dashboard/.test(document.body.innerText), null, { timeout: 30000 }); await sleep(1000);
  await p.locator('aside, nav').getByText('My Daily KPI', { exact: true }).first().click();
  await p.waitForSelector('[data-bo-points]', { timeout: 20000 });
  await p.waitForFunction(() => { const v = document.querySelector('[data-bo-pts="month"] [data-bo-pts-value]'); return v && v.textContent !== '0'; }, null, { timeout: 20000 }).catch(() => {});
  const val = (id) => p.locator(`[data-bo-pts="${id}"] [data-bo-pts-value]`).innerText();
  const pc = (id) => p.locator(`[data-bo-pts="${id}"] [data-bo-pts-pct]`).innerText();
  ok(await val('today') === '6' && await pc('today') === '60%', 'Today: 6 pts, 60% of the daily target (10)', (await val('today')) + ' ' + (await pc('today')));
  // month: POS install 2 x 5 + review 3 x 2 + summary 2 x 1.5 = 19 -> 10% of 200
  ok(await val('month') === '19' && await pc('month') === '10%', 'This month: 19 pts (app + portal tasks, same rule as KPI Performance), 10% of 200', (await val('month')) + ' ' + (await pc('month')));
  ok(!/45/.test(await p.locator('[data-bo-points]').innerText()), "another staff member's points are never shown");
  const yRow = await p.locator(`[data-bo-myday="${yday}"] [data-bo-myday-pts]`).innerText();
  ok(/13 pts · 4 tasks/.test(yRow), 'My last days: yesterday shows 13 pts · 4 tasks', yRow);
  const tRow = await p.locator('[data-bo-task="MV_HO_REVIEW_STICKER_ACCEPTANCE"] [data-bo-task-pts]').innerText();
  ok(/^2 pts each/.test(tRow), 'each task shows its points ("2 pts each")', tRow);
  const entryPts = await p.locator('[data-bo-entry="b1"] [data-bo-entry-pts]').innerText();
  ok(entryPts === '6', 'My recorded tasks: points column (3 x 2 = 6)', entryPts);
  // record 2 more today -> the footer shows the points, then the cards update after saving
  await p.locator('[aria-label="More Review sticker acceptance"]').click(); await p.locator('[aria-label="More Review sticker acceptance"]').click();
  const foot = await p.locator('[data-bo-total]').innerText();
  ok(/2 tasks to save · 4 pts/.test(foot), 'before saving: "2 tasks to save · 4 pts"', foot);
  const n0 = calls.filter((c) => c[0] === 'summary').length;
  await p.locator('[data-bo-save]').click();
  await p.waitForFunction(() => document.querySelector('[data-bo-pts="today"] [data-bo-pts-value]')?.textContent === '10', null, { timeout: 15000 }).catch(() => {});
  ok(calls.some((c) => c[0] === 'add' && c[1].qty === 2), 'saved through ho_entry_add');
  ok(calls.filter((c) => c[0] === 'summary').length > n0, 'after saving, the points are read again');
  ok(await val('today') === '10' && await pc('today') === '100%', 'Today after saving: 10 pts, 100%', (await val('today')) + ' ' + (await pc('today')));
  await p.screenshot({ path: process.env.SHOT_DIR ? process.env.SHOT_DIR + '/my_daily_kpi.png' : '/tmp/my_daily_kpi.png', fullPage: false });

  // ---- Settings -> KPI Points & Rules -> Add KPI Task -> Back Office: many at once
  await p.locator('aside, nav').getByText('Settings', { exact: true }).first().click(); await sleep(1500);
  await p.getByText('KPI Points & Rules').first().click().catch(() => {}); await sleep(1500);
  await p.getByRole('button', { name: /Add KPI Task/ }).click(); await sleep(300);
  await p.locator('[data-kpi-bo-toggle] input').check(); await sleep(300);
  ok(await p.locator('[data-kpi-bo-batch]').count() === 1, 'Back Office ticked: the many-at-once list opens');
  await p.locator('[aria-label="Task name 1"]').click();
  await p.evaluate(() => {
    const el = document.querySelector('[aria-label="Task name 1"]'); const dt = new DataTransfer();
    dt.setData('text/plain', 'Stock count, 2\nCash audit; 1.5\nReview sticker acceptance\nCash audit\nFAIL task, 1');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }); await sleep(300);
  ok(await p.locator('[data-kpi-bo-row]').count() === 5, 'a pasted list of 5 lines makes 5 rows');
  const pts2 = await p.locator('[aria-label="Points 2"]').inputValue();
  ok(pts2 === '1.5', 'points after ";" are read (Cash audit = 1.5)', pts2);
  const note3 = await p.locator('[data-kpi-bo-row-note="2"]').innerText();
  ok(/Already in the matrix/.test(note3), 'a task already in the matrix is flagged, not saved', note3);
  ok(/Already in this list above/.test(await p.locator('[data-kpi-bo-row-note="3"]').innerText()), 'a name twice in the list: the second copy is flagged');
  ok(!/Already/.test(await p.locator('[data-kpi-bo-row-note="1"]').innerText()), 'the first copy stays valid');
  await p.locator('[data-kpi-bo-batch]').scrollIntoViewIfNeeded(); await p.screenshot({ path: (process.env.SHOT_DIR || '/tmp') + '/bo_batch.png' });
  await p.locator('[aria-label="Remove row 4"]').click(); await sleep(200);
  await p.locator('[aria-label="Remove row 3"]').click(); await sleep(200);
  ok(/3 tasks ready/.test(await p.locator('[data-kpi-bo-count]').innerText()), '3 tasks ready after removing the 2 flagged rows');
  await p.locator('[data-kpi-bo-save]').click(); await sleep(1500);
  const saves = calls.filter((c) => c[0] === 'save').map((c) => c[1]);
  ok(saves.some((x) => x.code === 'MV_HO_STOCK_COUNT' && x.points === 2 && x.active === true) && saves.some((x) => x.code === 'MV_HO_CASH_AUDIT' && x.points === 1.5),
    'ONE Save created both: MV_HO_STOCK_COUNT (2 pts) and MV_HO_CASH_AUDIT (1.5 pts), Active', JSON.stringify(saves));
  const left = await p.locator('[data-kpi-bo-row]').count();
  ok(left === 1 && /Not saved: stand-in refused/.test(await p.locator('[data-kpi-bo-row-note="0"]').innerText()), 'the one that failed stays in the list with its reason; the saved ones leave it');
  const t = await p.evaluate(() => document.body.innerText);
  ok(/Stock count/.test(t) && /Cash audit/.test(t), 'the new tasks show in the KPI Point Matrix');
  ok(!errs.length, 'no page errors', errs.slice(0, 3).join(' | '));
  await b.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASS'); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('HARNESS ' + (e && e.stack || e)); process.exit(1); });
