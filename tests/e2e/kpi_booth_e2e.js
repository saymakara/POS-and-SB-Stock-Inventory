// (27 Nov 2026) KPI Performance: Booth Event is its own category (card, filter, column in the branch / staff / timeline
// tables, top 10, export). Merchant Visit no longer holds the booth; the totals are unchanged.
// Usage: build (stand-in URL), serve dist on :8500, then node kpi_booth_e2e.js   (SHOT=path.png saves a screenshot)
process.env.N_DEV = process.env.N_DEV || '300';
const S = require('./lib/standin.js');
const { chromium, B, sleep } = S;
let fails = 0; const ok = (c, m, x) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (x !== undefined && !c ? ' ' + JSON.stringify(x).slice(0, 300) : '')); if (!c) fails++; };
const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
const rule = (code, category, sub, points) => ({ code, category, sub_category: sub, points, active: true, unit: 'per task', sort_order: 1 });
const rules = [
  rule('KHQR_INSTALL', 'KHQR', 'KHQR New Installation', 1), rule('KHQR_REPLACE', 'KHQR', 'KHQR Replacement', 1),
  rule('KHQR_PRINT_LAMINATE', 'KHQR', 'KHQR Print & Laminate', 0.2),
  rule('MV_BOOTH_EVENT_FULL_DAY', 'Merchant Visit', 'Booth Event - Full Day', 30), rule('MV_BOOTH_EVENT_HALF_DAY', 'Merchant Visit', 'Booth Event - Half Day', 15),
  rule('MV_STANDBY_VIP_HALF_DAY', 'Merchant Visit', 'Standby VIP - Half Day', 15),
];
// booth 271126 on one day (as 27 Nov, names from the stand-in Staff Directory): 4 staff, 120 task points, equal share 30 each; one standby VIP half day
const st = (id, name, ki, kr, extra, adj, adjB) => ({ staff_id: id, staff_name: name, branch_id: '101', branch_name: 'Branch 101', khqr_install: ki, khqr_replace: kr, extra, adj_pts: adj, adj_booth: adjB, bo_khqr: -adjB });
const staff = [
  st('20010', 'STAFF Number10', 14, 27, { MV_BOOTH_EVENT_FULL_DAY: 1 }, -49.2, -49.2),
  st('20011', 'STAFF Number11', 5, 22, { MV_BOOTH_EVENT_FULL_DAY: 1 }, -32.4, -32.4),
  st('20012', 'STAFF Number12', 3, 13, { MV_BOOTH_EVENT_FULL_DAY: 1 }, -19.2, -19.2),
  st('20013', 'STAFF Number13', 2, 14, { MV_BOOTH_EVENT_FULL_DAY: 1 }, -19.2, -19.2),
  st('20014', 'STAFF Number14', 0, 0, { MV_STANDBY_VIP_HALF_DAY: 1 }, 0, 0),
];
const summary = () => ({
  rules, targets: {}, staff, daily: [{ period: today, khqr_install: 24, khqr_replace: 76, active_staff: 5, active_branches: 1, extra: { MV_BOOTH_EVENT_FULL_DAY: 4, MV_STANDBY_VIP_HALF_DAY: 1, KHQR_PRINT_LAMINATE: 10 }, adj_pts: -120, adj_booth: -120 }],
  weekly: [], quarterly: [], monthly: [{ period: today.slice(0, 7), khqr_install: 24, khqr_replace: 76, active_staff: 5, active_branches: 1, extra: { MV_BOOTH_EVENT_FULL_DAY: 4, MV_STANDBY_VIP_HALF_DAY: 1, KHQR_PRINT_LAMINATE: 10 }, adj_pts: -120, adj_booth: -120 }],
  monthly_staff: staff.map((s) => Object.assign({ month: today.slice(0, 7) }, s)),
  daily_staff: staff.map((s) => ({ day: today, staff_id: s.staff_id, staff_name: s.staff_name, branch_id: '101', branch_name: 'Branch 101', total_tasks: s.khqr_install + s.khqr_replace + 1, khqr_tasks: s.khqr_install + s.khqr_replace, mv_tasks: 1, booth_tasks: s.extra.MV_BOOTH_EVENT_FULL_DAY ? 1 : 0, total_pts: s.extra.MV_BOOTH_EVENT_FULL_DAY ? 30 : 15 })),
  daily_branch: [{ day: today, branch_id: '101', total_tasks: 105, khqr_tasks: 100, mv_tasks: 5, booth_tasks: 4, active_staff: 5, total_pts: 135 }],
  daily_from: today.slice(0, 8) + '01',
});
const route = async (r) => {
  const u = new URL(r.request().url());
  const send = (body) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) }).catch(() => {});
  if (u.pathname === '/rest/v1/rpc/kpi_dashboard_summary_lite' || u.pathname === '/rest/v1/rpc/kpi_dashboard_summary') return send(summary());
  if (u.pathname === '/rest/v1/rpc/kpi_dashboard_staff_slice_lite' || u.pathname === '/rest/v1/rpc/kpi_dashboard_staff_slice') { const s = summary(); return send({ rules: s.rules, targets: s.targets, staff: s.staff }); }
  if (u.pathname === '/rest/v1/kpi_point_rules') return send(rules);
  if (u.pathname === '/rest/v1/rpc/kpi_management_list') return send([{ staff_id: '20014', staff_name: 'STAFF Number14', level: 'MANAGEMENT' }, { staff_id: '20013', staff_name: 'STAFF Number13', level: 'SPECIAL_SHIFT' }]);
  return S.api(r);
};
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium' });
  const ctx = await b.newContext({ viewport: { width: Number(process.env.VW || 1600), height: 1000 }, acceptDownloads: true });
  await ctx.route(B + '/**', route);
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto('http://127.0.0.1:8500/index.html');
  await p.waitForSelector('#empId'); await p.fill('#empId', '8986'); await p.fill('#pw', 'Secret123');
  await p.click('button[type=submit]'); await p.waitForFunction(() => /Executive/.test(document.body.innerText)); await sleep(1500);
  const side = p.locator('aside, nav');
  await side.getByText('KPI Performance', { exact: true }).first().click();
  await p.waitForFunction(() => /STAFF Number10/i.test(document.querySelector('main')?.innerText || ''), null, { timeout: 15000 }).catch(() => {});
  await sleep(2500);
  const main = await p.textContent('main');
  ok(/Booth Event/.test(main), 'the page shows a Booth Event category');
  // (3 Dec 2026) KHQR Print & Laminate counts one task per KHQR installation (24 installations -> 24 tasks); no word "Exempt"; "Head Office" without "Branch"
  { const b = p.locator('main button', { hasText: 'Task Count' }).first(); if (await b.count()) { await b.click(); await sleep(900); } }
  await p.locator('main button', { hasText: /Show \d+ sub-category tasks/ }).first().click().catch(() => {}); await sleep(900);
  const plRow = await p.locator('[aria-label="Sorted sub-category tasks bar graph"] [role=listitem][aria-label*="KHQR Print & Laminate"]').first().evaluate((e) => e.getAttribute('aria-label') + ' | ' + e.innerText).catch(() => '');
  { const b = p.locator('main button', { hasText: 'By Points' }).first(); if (await b.count()) { await b.click(); await sleep(900); } }
  ok(/\b24 tasks\b/.test(plRow) && !/\b0 tasks|bonus/i.test(plRow), 'KHQR Print & Laminate: 24 tasks (the number of KHQR installations)', plRow);
  ok(!/Exempt/.test(main), 'no word "Exempt" on the page (Management staff shown as Management)');
  ok(!/Head Office Branch/.test(main), 'Head Office shown without the word "Branch"');
  const card = p.locator('main button', { hasText: 'Booth Event' }).filter({ hasText: 'full day' }).first();
  ok(await card.count() > 0 && /4 full day/.test(await card.innerText()), 'Booth Event card: 4 full days', await card.count() ? await card.innerText() : null);
  ok(await p.locator('main button', { hasText: /^Booth Event$/ }).count() >= 1 || /Booth Event/.test(main), 'Booth Event column header');
  // the staff table: the row of the booth staff member with 49.2 own points
  const staffTab = p.locator('main button', { hasText: /^Staff$/ }).first();
  if (await staffTab.count()) { await staffTab.click().catch(() => {}); await sleep(800); }
  const rowText = await p.locator('main button', { hasText: 'STAFF Number10' }).filter({ hasText: 'Branch 110' }).filter({ hasText: 'Officer' }).first().innerText().catch(() => '');
  ok(/30/.test(rowText), 'Booth staff (49.2 own points) total stays 30', rowText);
  // (3 Dec 2026) KPI role Special Shift: the staff member shows under "100 Special Shift", position Special Shift
  const ssRow = await p.locator('main button', { hasText: 'STAFF Number13' }).first().innerText().catch(() => '');
  ok(/Special Shift/.test(ssRow) && /(^|\D)100(\D|$)/.test(ssRow) && !/Special Shift Branch|Branch 1\d\d/.test(ssRow), 'Special Shift staff shown as "100 Special Shift"', ssRow);
  // (3 Dec 2026) the table's "Task" drop-down is now a search by Staff ID or branch code
  {
    const box = p.locator('[data-kpi-table-search] input').first();
    ok(await box.count() === 1 && !(await p.locator('select[aria-label="Filter table by task sub-category"]').count()), 'the table has a "Staff ID or branch code" search instead of the Task list');
    const rows = () => p.locator('main [class*="grid-cols-[24px_minmax("]').evaluateAll((els) => els.map((e) => e.innerText.replace(/\s+/g, ' ')).join(' | '));
    await box.fill('20012'); await sleep(900);
    const r1 = await rows();
    ok(/STAFF Number12\b/.test(r1) && !/STAFF Number1[0134]\b/.test(r1), 'Staff ID 20012: only that staff member', r1.slice(0, 300));
    await box.fill('110'); await sleep(900);
    const r2 = await rows();
    ok(/STAFF Number10\b/.test(r2) && !/STAFF Number1[1-4]\b/.test(r2), 'branch code 110: only the staff of branch 110', r2.slice(0, 300));
    await box.fill(''); await sleep(900);
    ok(/STAFF Number11\b/.test(await rows()), 'cleared: all staff again');
  }
  ok(!/−|-\d/.test(rowText) && (rowText.match(/(^|\n)30(\n|$)/g) || []).length >= 2, 'Booth staff: Booth Event column shows the real booth points 30 (no minus); KHQR at the booth counted there', rowText);
  // (27 Nov 2026) staff table: names, branches and Status labels are not cut off
  const cut = await p.evaluate(() => Array.from(document.querySelectorAll('main [class*="24px_minmax(1"]')).flatMap((row) => Array.from(row.querySelectorAll('span'))).filter((el) => el.children.length === 0 && el.innerText.trim() && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow === 'hidden').map((el) => el.innerText).slice(0, 5));
  ok(cut.length === 0, 'no text cut off in the KPI tables', cut);
  ok(!/Code \d/.test(await p.textContent('main')), 'branch code shown as a number only (no word "Code")');
  const over = await p.evaluate(() => { const r = document.querySelector('main [class*="24px_minmax(1"]'); if (!r) return 'no row'; const sc = r.closest('.overflow-x-auto'); return sc ? sc.scrollWidth - sc.clientWidth : 'no scroller'; });
  ok(over === 0, `the staff table fits the page width (${process.env.VW || 1600} px), Status column fully visible`, over);
  const hdrCut = await p.evaluate(() => Array.from(document.querySelectorAll('main [class*="24px_minmax(1"].glass-table-thead button span')).filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.innerText));
  ok(hdrCut.length === 0, 'staff table headings fully visible', hdrCut);
  const brTab = p.locator('main button', { hasText: 'KPI by Branch' }).first();
  if (await brTab.count()) {
    await brTab.click(); await sleep(1000);
    const overB = await p.evaluate(() => { const r = document.querySelector('main [class*="24px_minmax(1"][class*="minmax(40px"]'); if (!r) return 'no row'; const sc = r.closest('.overflow-x-auto'); return sc ? sc.scrollWidth - sc.clientWidth : 'no scroller'; });
    ok(overB === 0, `the branch table fits the page width (${process.env.VW || 1600} px)`, overB);
    if (process.env.SHOT3) await p.screenshot({ path: process.env.SHOT3 });
    await p.locator('main button', { hasText: 'KPI by Staff' }).first().click(); await sleep(800);
  }
  if (process.env.SHOT) { await p.screenshot({ path: process.env.SHOT, fullPage: false }); }
  // filter: Booth Event shows only booth staff
  const sel = p.locator('main select').filter({ has: p.locator('option[value="Booth Event"]') }).first();
  ok(await sel.count() > 0, 'category filter has Booth Event');
  if (await sel.count()) {
    await sel.selectOption('Booth Event'); await sleep(1200);
    const t = await p.textContent('main');
    // (29 Nov 2026) the staff table rows only (the Top 10 board above is the overall ranking, not filtered by category)
    const rowsTxt = await p.locator('main [class*="grid-cols-[24px_minmax("]').evaluateAll((els) => els.map((e) => e.innerText).join(' | '));
    ok(/STAFF Number10\b/.test(rowsTxt) && !/STAFF Number14\b/.test(rowsTxt), 'Booth Event filter: booth staff only (the standby staff member is not listed)', rowsTxt.slice(0, 300));
    if (process.env.SHOT2) await p.screenshot({ path: process.env.SHOT2, fullPage: false });
  }
  // (27 Nov 2026) Staff Daily view follows the By Points / Task Count switch
  const dailyTab = p.locator('main button', { hasText: /Staff Daily (Points|Tasks)/ }).first();
  if (await dailyTab.count()) {
    const mode = async (label) => { const b = p.locator('main button', { hasText: label }).first(); if (await b.count()) { await b.click(); await sleep(900); } };
    await mode('By Points');
    await dailyTab.click(); await sleep(1500);
    const dailyRow = () => p.locator('main table', { hasText: /Month (Points|Tasks)/ }).locator('tr', { hasText: 'STAFF Number10' }).first().innerText().catch(() => '');
    const rowPts = await dailyRow();
    ok(/Staff Daily Points/.test(await p.textContent('main')) && /Month Points/.test(await p.textContent('main')), 'By Points: the view is "Staff Daily Points" with "Month Points"');
    ok(/\b30\b/.test(rowPts) && !/\b42\b/.test(rowPts), 'By Points: the booth staff member shows 30 points that day (not 42 tasks)', rowPts);
    await mode('Task Count');
    const rowTasks = await dailyRow();
    ok(/Staff Daily Tasks/.test(await p.textContent('main')) && /\b42\b/.test(rowTasks), 'Task Count: back to "Staff Daily Tasks" with 42 tasks', rowTasks);
    if (process.env.SHOT4) { await mode('By Points'); await p.screenshot({ path: process.env.SHOT4 }); }
  } else ok(false, 'Staff Daily tab found');
  ok(errs.length === 0, 'no page errors ' + errs.join(' | '));
  await b.close(); console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
