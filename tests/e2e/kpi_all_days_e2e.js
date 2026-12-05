// (5 Dec 2026) Tasks done on a Saturday, a Sunday or a Cambodian public holiday count toward KPI in the
// Branch Daily and Staff Daily tables (month total, % of target and pacing). The targets still use work days.
// Usage: build (stand-in URL), serve dist on :8500, then node kpi_all_days_e2e.js
process.env.N_DEV = process.env.N_DEV || '300';
const S = require('./lib/standin.js');
const { chromium, B, sleep } = S;
let fails = 0; const ok = (c, m, x) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (x !== undefined && !c ? ' ' + JSON.stringify(x).slice(0, 400) : '')); if (!c) fails++; };
// November 2026: Fri 6 (work day, 2 tasks), Mon 9 (Independence Day holiday, 3), Sat 21 (4), Sun 22 (5) = 14 tasks
const DAYS = { '2026-11-06': 2, '2026-11-09': 3, '2026-11-21': 4, '2026-11-22': 5 };
const TOTAL = 14;
const row = (d, n) => ({ day: d, staff_id: '20001', staff_name: 'STAFF Number1', branch_id: '101', branch_name: 'Branch 101', total_tasks: n, khqr_tasks: n });
const summary = () => ({
  rules: [], targets: { working_days_mode: 'mon_fri', exclude_holidays: true },
  staff: [{ staff_id: '20001', staff_name: 'STAFF Number1', branch_id: '101', branch_name: 'Branch 101', khqr_install: TOTAL }],
  daily: Object.entries(DAYS).map(([d, n]) => ({ period: d, khqr_install: n, active_staff: 1, active_branches: 1 })),
  weekly: [], quarterly: [],
  monthly: [{ period: '2026-11', khqr_install: TOTAL, active_staff: 1, active_branches: 1 }],
  monthly_staff: [{ month: '2026-11', staff_id: '20001', staff_name: 'STAFF Number1', branch_id: '101', branch_name: 'Branch 101', khqr_install: TOTAL }],
  daily_staff: Object.entries(DAYS).map(([d, n]) => row(d, n)),
  daily_branch: Object.entries(DAYS).map(([d, n]) => ({ day: d, branch_id: '101', total_tasks: n, khqr_tasks: n, active_staff: 1 })),
  daily_from: '2026-09-01',
});
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium' });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.route(B + '/**', async (r) => {
    const u = new URL(r.request().url());
    const json = (o) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(o) });
    if (u.pathname === '/rest/v1/rpc/kpi_dashboard_summary_lite') return json(summary());
    if (u.pathname === '/rest/v1/rpc/kpi_dashboard_staff_slice_lite') { const s = summary(); return json({ rules: s.rules, targets: s.targets, staff: s.staff }); }
    return S.api(r);
  });
  const p = await ctx.newPage();
  await p.clock.setFixedTime(new Date('2026-11-26T05:00:00Z'));
  const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto('http://127.0.0.1:8500/index.html');
  await p.waitForSelector('#empId'); await p.fill('#empId', '8986'); await p.fill('#pw', 'Secret123');
  await p.click('button[type=submit]'); await p.waitForFunction(() => /Executive/.test(document.body.innerText)); await sleep(1500);
  await p.locator('aside, nav').getByText('KPI Performance', { exact: true }).first().click(); await sleep(2500);
  await p.locator('main button', { hasText: /^Task Count$/ }).first().click(); await sleep(600);

  await p.getByRole('tab', { name: /Branch Daily Tasks/ }).click(); await sleep(1500);
  let txt = await p.textContent('main');
  let m = /Month Tasks:\s*([\d,]+)/.exec(txt || '');
  ok(m && Number(m[1]) === TOTAL, 'Branch Daily: month total includes the Saturday, Sunday and holiday tasks (' + (m && m[1]) + ' of ' + TOTAL + ')');
  ok(/Not a work day · tasks still count toward KPI|tasks still count toward KPI/.test(await p.content()), 'weekend / holiday cells say the tasks still count');
  await p.screenshot({ path: process.env.SHOT_DIR ? process.env.SHOT_DIR + '/all_days_branch.png' : '/dev/null' }).catch(() => {});

  await p.getByRole('tab', { name: /Staff Daily Tasks/ }).click(); await sleep(1500);
  txt = await p.textContent('main');
  m = /Month Tasks:\s*([\d,]+)/.exec(txt || '');
  ok(m && Number(m[1]) === TOTAL, 'Staff Daily: month total includes the Saturday, Sunday and holiday tasks (' + (m && m[1]) + ' of ' + TOTAL + ')');
  // the monthly target still uses work days: November 2026 has 17 work days (30 days - 9 weekend - 4 weekday holidays)
  ok(/Work Days:\s*17 days/.test(txt || ''), 'targets still use work days (17 in November 2026)', (/Work Days:[^)]*\)/.exec(txt || '') || [''])[0]);
  ok(errs.length === 0, 'no page errors ' + errs.join(' | '));
  await b.close(); console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
