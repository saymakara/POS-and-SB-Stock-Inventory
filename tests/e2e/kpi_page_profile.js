// (3 Dec 2026) KPI Performance at live size: how long the page takes to open and to answer each tap.
// Data shaped like the live summary of 3 Dec 2026: 345 staff (130 Phnom Penh in Staff Directory + 215 Regional from the
// Merchant Visit Staff tab), ~63 branches, ~5,000 day-by-staff rows, ~2,000 day-by-branch rows, 770 month-by-staff rows.
// For each step: nextPaint = click -> the first frame after it, settle = click -> the end of the last long task
// (the page is calm again), longest = the longest main-thread task, blocked = sum of long-task time over 50 ms.
// Usage: build (stand-in URL), serve dist on :8500, CPU=4 node tests/e2e/kpi_page_profile.js   (OUT=file.json to save)
const S = require('./lib/standin.js');
const { chromium, B, sleep } = S;
const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
const ym = today.slice(0, 7);
const rule = (code, category, sub, points, reg) => ({ code, category, sub_category: sub, points, points_regional: reg ?? null, active: true, unit: 'per task', sort_order: 1, is_system: true });
const rules = [rule('POS_INSTALL', 'POS Terminal', 'POS New Installation', 5), rule('POS_REPLACE', 'POS Terminal', 'POS Replacement', 5), rule('SB_INSTALL', 'Sound Box', 'SB New Installation', 5),
  rule('SB_REPLACE', 'Sound Box', 'SB Replacement', 4), rule('KHQR_INSTALL', 'KHQR', 'KHQR New Installation', 1, 3), rule('KHQR_REPLACE', 'KHQR', 'KHQR Replacement', 1, 2),
  rule('CC_PRIMARY', 'Credit Card', 'Primary', 15), rule('CC_SUPP', 'Credit Card', 'Supplementary', 5), rule('MV_KEY_MERCHANT_VISIT', 'Merchant Visit', 'Key Merchant Visit', 0.5),
  rule('MV_QR_REFRESHMENT', 'Merchant Visit', 'QR Refreshment', 0.5)];
const PP = S.BR.slice(1, 33);
const REG = Array.from({ length: 31 }, (_, i) => String(201 + i));
const staff = [];
for (let i = 0; i < 130; i++) staff.push({ id: String(20000 + i), name: 'STAFF Number' + i, br: S.BR[i % 33] === '100' ? '101' : S.BR[i % 33], reg: false });
for (let i = 0; i < 215; i++) staff.push({ id: String(40000 + i), name: 'REG Staff' + i, br: REG[i % REG.length], reg: true });
const counts = (i) => ({ pos_install: i % 7, pos_replace: i % 3, sb_install: i % 11, sb_replace: i % 4, khqr_install: 20 + (i * 7) % 90, khqr_replace: 10 + (i * 3) % 60,
  khqr_materials: i % 5, cc_primary: i % 5, cc_supp: i % 2, pos_battery: 0, sb_maint: 0, sb_return: 0, pos_submitted: i % 9, pos_rejected: i % 2, sb_submitted: i % 8, sb_rejected: 0, khqr_failed: i % 3, cc_submitted: i % 6, cc_rejected: 0,
  extra: { MV_KEY_MERCHANT_VISIT: i % 9, MV_QR_REFRESHMENT: i % 4 } });
const staffRows = staff.map((s, i) => ({ staff_id: s.id, staff_name: s.name, branch_id: s.br, branch_name: 'Branch ' + s.br, ...counts(i) }));
const months = Array.from({ length: 3 }, (_, k) => { const d = new Date(today + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() - 2 + k); return d.toISOString().slice(0, 7); });
const days = Array.from({ length: 43 }, (_, k) => { const d = new Date(today + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - 42 + k); return d.toISOString().slice(0, 10); });
const activeStaff = staff.filter((_, i) => i % 3 !== 2);   // ~230 active staff, ~117 on a day
const summary = () => ({
  rules, targets: { staff_daily_target: 25, staff_monthly_target: 450, branch_daily_target: 125, branch_monthly_target: 2250, work_days_in_month: 22, holiday_days_count: 0, exclude_holidays: true, working_days_mode: 'mon_fri' },
  staff: staffRows, weekly: [], quarterly: [],
  daily: days.map((d) => ({ period: d, khqr_install: 300, khqr_replace: 120, active_staff: 120, active_branches: 46 })),
  monthly: months.map((m) => ({ period: m, khqr_install: 6000, khqr_replace: 2400, active_staff: 230, active_branches: 60 })),
  monthly_staff: months.flatMap((m) => staffRows.slice(0, 257).map((s) => Object.assign({ month: m }, s))),
  daily_staff: days.flatMap((d, di) => activeStaff.filter((_, i) => (i + di) % 2 === 0).map((s, i) => ({ day: d, staff_id: s.id, staff_name: s.name, branch_id: s.br, branch_name: 'Branch ' + s.br,
    total_tasks: 5 + (i % 9), pos_tasks: i % 2, sb_tasks: i % 3, khqr_tasks: 4, cc_tasks: 0, mv_tasks: 1, booth_tasks: 0, total_pts: 6 + (i % 9) }))),
  daily_branch: days.flatMap((d) => PP.concat(REG.slice(0, 14)).map((b) => ({ day: d, branch_id: b, total_tasks: 40, pos_tasks: 2, sb_tasks: 3, khqr_tasks: 30, cc_tasks: 1, mv_tasks: 4, booth_tasks: 0, active_staff: 4, total_pts: 45 }))),
  daily_from: days[0],
});
const mvStaff = staff.map((s) => ({ staff_id: s.id, name: s.name, branch_text: s.br + '-Branch ' + s.br, branch_id: s.br, supervisor: '', region: s.reg ? 'Regional' : 'Phnom Penh', active: true, manager: false, zone_lead: false, in_sheet: true }));
let summaryBytes = 0;
const route = async (r) => {
  const u = new URL(r.request().url());
  const send = (body) => { const t = JSON.stringify(body); if (/summary/.test(u.pathname)) summaryBytes = t.length; return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: t }).catch(() => {}); };
  if (/rpc\/kpi_dashboard_summary(_lite)?$/.test(u.pathname)) return send(summary());
  if (/rpc\/kpi_dashboard_staff_slice(_lite)?$/.test(u.pathname)) { const s = summary(); return send({ rules: s.rules, targets: s.targets, staff: s.staff }); }
  if (u.pathname === '/rest/v1/rpc/kpi_get_settings_fast') { const s = summary(); return send({ rules: s.rules, targets: s.targets }); }
  if (u.pathname === '/rest/v1/rpc/mv_staff_list') return send({ staff: mvStaff, state: { last_sync_at: today + 'T01:00:00Z', last_count: mvStaff.length, last_regional: 215 } });
  if (u.pathname === '/rest/v1/kpi_point_rules') return send(rules);
  if (u.pathname === '/rest/v1/branches' && r.request().method() === 'GET') {
    return send(S.BR.map((id) => ({ id, code: id, name: id === '100' ? 'Head Office' : 'Branch ' + id, region: 'Phnom Penh' })).concat(REG.map((id) => ({ id, code: id, name: 'Branch ' + id, region: 'Provincial' }))));
  }
  return S.api(r);
};

// in the page: click, then measure the frame after it and the long tasks until 1.2 s without one
const STEP = async ({ sel, text, waitSel }) => {
  const el = Array.from(document.querySelectorAll(sel)).find((x) => new RegExp(text).test((x.textContent || x.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim()));
  if (!el) return { step: text, missing: true };
  const tasks = [];
  const po = new PerformanceObserver((l) => l.getEntries().forEach((e) => tasks.push([e.startTime, e.duration])));
  po.observe({ type: 'longtask', buffered: false });
  const t0 = performance.now();
  el.click();
  const nextPaint = await new Promise((res) => requestAnimationFrame(() => setTimeout(() => res(performance.now() - t0), 0)));
  let shown = -1;
  if (waitSel) {
    const lim = t0 + 8000;
    await new Promise((res) => { const chk = () => { if (document.querySelector(waitSel)) { shown = performance.now() - t0; res(); } else if (performance.now() > lim) res(); else requestAnimationFrame(chk); }; chk(); });
  }
  // calm: 1.2 s with no long task
  await new Promise((res) => { let last = performance.now(); const n0 = { v: 0 }; const iv = setInterval(() => { if (tasks.length !== n0.v) { n0.v = tasks.length; last = performance.now(); } if (performance.now() - last > 1200 || performance.now() - t0 > 15000) { clearInterval(iv); res(); } }, 100); });
  po.disconnect();
  const after = tasks.filter(([s]) => s >= t0 - 5);
  const settle = after.length ? Math.max(...after.map(([s, d]) => s + d)) - t0 : nextPaint;
  return { step: text, nextPaint: Math.round(nextPaint), shown: Math.round(shown), settle: Math.round(Math.max(settle, nextPaint)), longest: Math.round(Math.max(0, ...after.map((x) => x[1]))), blocked: Math.round(after.reduce((a, [, d]) => a + Math.max(0, d - 50), 0)) };
};

(async () => {
  const b = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const ctx = await b.newContext({ viewport: { width: 1600, height: 1000 } }); await ctx.route(B + '/**', route);
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  const cpu = Number(process.env.CPU || 4);
  await p.goto('http://127.0.0.1:' + (process.env.DIST_PORT || '8500') + '/index.html'); await p.waitForSelector('#empId');
  await p.fill('#empId', '8986'); await p.fill('#pw', 'Secret123'); await p.click('button[type=submit]');
  await p.waitForFunction(() => /Executive|Dashboard/.test(document.body.innerText), null, { timeout: 30000 }); await sleep(2500);
  if (cpu > 1) { const c = await ctx.newCDPSession(p); await c.send('Emulation.setCPUThrottlingRate', { rate: cpu }); }
  const step = (sel, text, waitSel) => p.evaluate(STEP, { sel, text, waitSel });
  const out = [];
  // 1. open (first time this visit: the summary is downloaded)
  out.push(Object.assign(await step('aside a, aside button, nav a, nav button', '^KPI Performance$', 'main tbody tr td'), { step: 'open KPI Performance (first)' }));
  await sleep(1000);
  // 2. taps inside the page
  for (const t of ['^Phnom Penh', '^Regional', '^All$']) out.push(Object.assign(await step('[role=tab]', t), { step: 'region ' + t }));
  for (const t of ['^KPI by Branch', '^Staff Monthly KPI', '^Branch Monthly KPI', '^Staff Daily', '^Branch Daily', '^KPI by Staff']) out.push(Object.assign(await step('main [role=tab], main button', t), { step: 'table ' + t }));
  for (const per of ['Today \\(Daily\\)', 'This week', 'All time', 'This month']) {
    await p.locator('button[aria-label="Period and custom date filter"]').first().click(); await sleep(400);
    out.push(Object.assign(await step('[role=dialog] button, button', '^' + per), { step: 'period ' + per.replace(/\\/g, '') }));
  }
  // 3. typing in the search box: time for each key to show
  const typing = await p.evaluate(async () => {
    const el = document.querySelector('input[aria-label="Search branch or staff"]'); if (!el) return null;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; const res = [];
    let longest = 0; const po = new PerformanceObserver((l) => l.getEntries().forEach((e) => { longest = Math.max(longest, e.duration); })); po.observe({ type: 'longtask' });
    for (const v of ['S', 'ST', 'STA', 'STAF', 'STAFF', 'STAFF N', 'STAFF Number1', '']) {
      const t0 = performance.now(); setter.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))); res.push(Math.round(performance.now() - t0)); await new Promise((r) => setTimeout(r, 120));
    }
    await new Promise((r) => setTimeout(r, 1200)); po.disconnect();
    return { perKeyMs: res, longest: Math.round(longest) };
  });
  // 4. leave and come back (kept in memory)
  await p.locator('aside, nav').getByText('Dashboard', { exact: true }).first().click().catch(() => {}); await sleep(2500);
  out.push(Object.assign(await step('aside a, aside button, nav a, nav button', '^KPI Performance$', 'main tbody tr td'), { step: 'open KPI Performance (again)' }));
  const res = { cpu, summaryKB: Math.round(summaryBytes / 1024), steps: out, typing, errors: errs.slice(0, 3) };
  console.table(out);
  console.log('typing', JSON.stringify(typing), 'summary KB', res.summaryKB, 'errors', errs.length);
  if (process.env.OUT) require('fs').writeFileSync(process.env.OUT, JSON.stringify(res, null, 1));
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
