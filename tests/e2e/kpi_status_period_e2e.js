// (5 Dec 2026) The Status of the Staff table follows the period shown, like the % column. On "Today (Daily)" a staff
// member at 30% of the daily target is "Needs Improvement" (before: "Outstanding", because this month's pace,
// Day 4/22, was applied to the daily target). "This month" still rates on the pace so far.
// Usage: build (stand-in URL), serve dist on :8500, then node kpi_status_period_e2e.js
process.env.N_DEV = process.env.N_DEV || '300';
const S = require('./lib/standin.js');
const { chromium, B, sleep } = S;
let fails = 0; const ok = (c, m, x) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (x !== undefined && !c ? ' ' + JSON.stringify(x).slice(0, 400) : '')); if (!c) fails++; };
// (5 Dec 2026, later) nobody reaches the daily target (10): the % uses the configured target, not a fallback
// (before: the group average, at least 8 pts, so 9 pts read 112.5% / Outstanding)
const ST = [['20001', 'STAFF Number1', 3], ['20002', 'STAFF Number2', 9], ['20003', 'STAFF Number3', 8]];
const summary = () => ({
  rules: [{ code: 'KHQR_INSTALL', category: 'KHQR', sub_category: 'KHQR New Installation', description: 'x', points: 1, unit: 'per merchant', active: true, is_system: true, sort_order: 80 }],
  targets: { staff_daily_target: 10, branch_daily_target: 30, staff_weekly_target: 50, branch_weekly_target: 150, staff_monthly_target: 220, branch_monthly_target: 660, staff_quarterly_target: 660, branch_quarterly_target: 1980, working_days_mode: 'mon_fri', exclude_holidays: true, work_days_in_month: 22 },
  staff: ST.map(([id, name, n]) => ({ staff_id: id, staff_name: name, branch_id: '101', branch_name: 'Branch 101', khqr_install: n })),
  daily: [{ period: '2026-12-04', khqr_install: 20, active_staff: 3, active_branches: 1 }], weekly: [], quarterly: [],
  monthly: [{ period: '2026-12', khqr_install: 20, active_staff: 3, active_branches: 1 }],
  monthly_staff: ST.map(([id, name, n]) => ({ month: '2026-12', staff_id: id, staff_name: name, branch_id: '101', branch_name: 'Branch 101', khqr_install: n })),
  daily_staff: ST.map(([id, name, n]) => ({ day: '2026-12-04', staff_id: id, staff_name: name, branch_id: '101', branch_name: 'Branch 101', total_tasks: n, khqr_tasks: n })),
  daily_branch: [{ day: '2026-12-04', branch_id: '101', total_tasks: 20, khqr_tasks: 20, active_staff: 3 }],
  daily_from: '2026-09-01',
});
const rowOf = async (p, name) => p.evaluate((nm) => {
  const re = /(Outstanding|Meet Target|Near\/Below Target|Needs Improvement)/;
  const hits = [...document.querySelectorAll('main div, main tr')].filter((e) => e.innerText && e.innerText.includes(nm) && re.test(e.innerText) && /%/.test(e.innerText));
  hits.sort((x, y) => x.innerText.length - y.innerText.length);
  return hits[0] ? hits[0].innerText.replace(/\s+/g, ' ') : '';
}, name);
const card = async (p, label) => p.evaluate((l) => {
  const el = [...document.querySelectorAll('[data-testid=kpi-summary-cards] *')].find((e) => e.children.length === 0 && e.textContent.trim().toLowerCase() === l.toLowerCase());
  let r = el; for (let i = 0; r && i < 6; i++) { r = r.parentElement; if (r && r.innerText.length > 30) break; }
  return r ? r.innerText.replace(/\s+/g, ' ') : '';
}, label);
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium' });
  const ctx = await b.newContext({ viewport: { width: 1600, height: 1000 } });
  await ctx.route(B + '/**', async (r) => {
    const u = new URL(r.request().url());
    const json = (o) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(o) });
    if (u.pathname === '/rest/v1/rpc/kpi_dashboard_summary_lite') return json(summary());
    if (u.pathname === '/rest/v1/rpc/kpi_dashboard_staff_slice_lite') { const s = summary(); return json({ rules: s.rules, targets: s.targets, staff: s.staff }); }
    return S.api(r);
  });
  const p = await ctx.newPage();
  await p.clock.setFixedTime(new Date('2026-12-04T05:00:00Z'));   // Friday 4 Dec 2026: work day 4 of 22
  const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto('http://127.0.0.1:8500/index.html');
  await p.waitForSelector('#empId'); await p.fill('#empId', '8986'); await p.fill('#pw', 'Secret123');
  await p.click('button[type=submit]'); await p.waitForFunction(() => /Executive/.test(document.body.innerText)); await sleep(1500);
  await p.locator('aside, nav').getByText('KPI Performance', { exact: true }).first().click(); await sleep(2500);
  const staffTab = async () => { await p.locator('main button, main [role=tab]', { hasText: /Staff KPI/ }).first().click(); await sleep(1200); };
  await staffTab();

  // This month: % of the configured monthly target (220): 9 pts = 4.1%; Status on the pace so far (Day 4/22 = 40 pts):
  // 22.5% → Needs Improvement
  const m2 = await rowOf(p, 'STAFF Number2');
  ok(/4\.1%/.test(m2) && /Needs Improvement/.test(m2), 'This month: % of the configured 220 pts; Status on the pace so far', m2);

  // Today (Daily): rated on the daily target (10 pts)
  await p.locator('[data-kpi-period] button').first().click(); await sleep(400);
  await p.getByText('Today (Daily)', { exact: true }).first().click(); await sleep(2500);
  await staffTab();
  const r1 = await rowOf(p, 'STAFF Number1'); const r2 = await rowOf(p, 'STAFF Number2'); const r3 = await rowOf(p, 'STAFF Number3');
  ok(/30%/.test(r1) && /Needs Improvement/.test(r1), 'Today: 3 of 10 pts = 30% → Needs Improvement (was Outstanding)', r1);
  ok(/90%/.test(r2) && /Near\/Below Target/.test(r2), 'Today: 9 of 10 pts = 90% → Near/Below Target (was 112.5% / Outstanding: fallback target 8)', r2);
  ok(/80%/.test(r3) && /Near\/Below Target/.test(r3), 'Today: 8 of 10 pts = 80% → Near/Below Target', r3);
  const rr = await card(p, 'Daily Run Rate');
  ok(/20\s*\/\s*day/.test(rr) && /1 day/.test(rr) && !/Day 4\/22/.test(rr), 'Today: Daily Run Rate is today\'s 20 pts / day (not divided by Day 4/22)', rr);
  const head = await p.textContent('main');
  ok(/Target\s*10\s*pts\/staff\s*\(per day\)/.test(head || ''), 'table header names the daily target', (/Target[^)]{0,40}\)/.exec(head || '') || [''])[0]);
  if (process.env.SHOT_DIR) await p.screenshot({ path: process.env.SHOT_DIR + '/status_today.png' });
  ok(errs.length === 0, 'no page errors ' + errs.join(' | '));
  await b.close(); console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
