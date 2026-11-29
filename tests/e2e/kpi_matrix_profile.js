// (29 Nov 2026) KPI Performance -> Branch & Staff Performance Matrix: tap -> the control shows selected -> next frame painted,
// and the longest main-thread task, for every matrix tab, the Level tabs and By Points / Task Count. Realistic size: 131 staff,
// 34 branches, 11 months, 30 days. Usage: build (stand-in URL), serve dist on :8500, node kpi_matrix_profile.js  (CPU=4 to slow down)
const S = require('./lib/standin.js');
const { chromium, B, sleep } = S;
const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
const ym = today.slice(0, 7);
const rule = (code, category, sub, points) => ({ code, category, sub_category: sub, points, active: true, unit: 'per task', sort_order: 1 });
const rules = [rule('POS_INSTALL', 'POS Terminal', 'POS New Installation', 5), rule('SB_INSTALL', 'Sound Box', 'SB New Installation', 5),
  rule('KHQR_INSTALL', 'KHQR', 'KHQR New Installation', 1), rule('KHQR_REPLACE', 'KHQR', 'KHQR Replacement', 1), rule('CC_PRIMARY', 'Credit Card', 'Primary', 3),
  rule('MV_VISIT', 'Merchant Visit', 'Visit', 0.5)];
const BRS = S.BR.slice(1, 35);
const staff = Array.from({ length: 131 }, (_, i) => ({ staff_id: String(20000 + i), staff_name: 'STAFF Number' + i, branch_id: BRS[i % BRS.length], branch_name: 'Branch ' + BRS[i % BRS.length],
  pos_install: i % 7, sb_install: i % 11, khqr_install: 20 + (i * 7) % 90, khqr_replace: 10 + (i * 3) % 60, cc_primary: i % 5, extra: { MV_VISIT: i % 9 } }));
const months = Array.from({ length: 11 }, (_, k) => `${ym.slice(0, 4)}-${String(k + 1).padStart(2, '0')}`).filter((m) => m <= ym);
const days = Array.from({ length: 28 }, (_, k) => `${ym}-${String(k + 1).padStart(2, '0')}`).filter((d) => d <= today);
const summary = () => ({
  rules, targets: {}, staff, weekly: [], quarterly: [],
  daily: days.map((d) => ({ period: d, khqr_install: 300, khqr_replace: 120, active_staff: 120, active_branches: 34 })),
  monthly: months.map((m) => ({ period: m, khqr_install: 6000, khqr_replace: 2400, active_staff: 125, active_branches: 34 })),
  monthly_staff: months.flatMap((m) => staff.map((s) => Object.assign({ month: m }, s))),
  daily_staff: days.flatMap((d) => staff.map((s, i) => ({ day: d, staff_id: s.staff_id, staff_name: s.staff_name, branch_id: s.branch_id, branch_name: s.branch_name, total_tasks: 5 + (i % 9), khqr_tasks: 4, mv_tasks: 1, booth_tasks: 0, total_pts: 6 + (i % 9) }))),
  daily_branch: days.flatMap((d) => BRS.map((b) => ({ day: d, branch_id: b, total_tasks: 40, khqr_tasks: 30, mv_tasks: 10, booth_tasks: 0, active_staff: 4, total_pts: 45 }))),
  daily_from: ym + '-01',
});
const route = async (r) => {
  const u = new URL(r.request().url());
  const send = (body) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) }).catch(() => {});
  if (/rpc\/kpi_dashboard_summary(_lite)?$/.test(u.pathname)) return send(summary());
  if (/rpc\/kpi_dashboard_staff_slice(_lite)?$/.test(u.pathname)) { const s = summary(); return send({ rules: s.rules, targets: s.targets, staff: s.staff }); }
  if (u.pathname === '/rest/v1/kpi_point_rules') return send(rules);
  return S.api(r);
};
(async () => {
  const b = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const ctx = await b.newContext({ viewport: { width: 1600, height: 1000 } }); await ctx.route(B + '/**', route);
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  if (process.env.CPU) { const c = await ctx.newCDPSession(p); await c.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.CPU) }); }
  await p.goto('http://127.0.0.1:8500/index.html'); await p.waitForSelector('#empId');
  await p.fill('#empId', '8986'); await p.fill('#pw', 'Secret123'); await p.click('button[type=submit]');
  await p.waitForFunction(() => /Executive|Dashboard/.test(document.body.innerText), null, { timeout: 30000 }); await sleep(1500);
  await p.locator('aside, nav').getByText('KPI Performance', { exact: true }).first().click();
  await p.waitForFunction(() => /STAFF Number1\b/.test(document.querySelector('main')?.innerText || ''), null, { timeout: 30000 }).catch(() => {}); await sleep(2500);
  // tap a control inside the page and time until it shows selected (aria-selected / aria-pressed / active class) + a painted frame
  const tap = (sel, text) => p.evaluate(async ({ sel, text }) => {
    const el = Array.from(document.querySelectorAll(sel)).find((x) => new RegExp(text).test(x.textContent.replace(/\s+/g, ' ').trim()));
    if (!el) return { text, ms: -1 };
    let longest = 0; const po = new PerformanceObserver((l) => l.getEntries().forEach((e) => { longest = Math.max(longest, e.duration); })); po.observe({ entryTypes: ['longtask'] });
    const isOn = () => el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-pressed') === 'true';
    const t0 = performance.now(); el.click(); const tSync = performance.now() - t0;
    // the first frame (rAF) that finds the tab selected is the frame that paints it
    let ms = -1;
    await new Promise((res) => { const lim = t0 + 3000; const chk = () => { if (isOn()) { ms = performance.now() - t0; res(); } else if (performance.now() > lim) res(); else requestAnimationFrame(chk); }; requestAnimationFrame(chk); }); await new Promise((r) => setTimeout(r, 700)); po.disconnect();
    return { text, ms: Math.round(ms), sync: Math.round(tSync), longTask: Math.round(longest) };
  }, { sel, text });
  const out = [];
  for (const t of ['^KPI by Branch', '^Staff Monthly KPI', '^Branch Monthly KPI', '^Staff Daily', '^Branch Daily', '^KPI by Staff']) out.push(await tap('main [role=tab], main button', t));
  for (const t of ['^Field Officers', '^HO Support', '^Team Lead', '^Management', '^All \\(']) out.push(await tap('[aria-label="Staff level filter"] [role=tab]', t));
  for (const t of ['^Task Count$', '^By Points$']) out.push(await tap('button', t));
  // Task / Status lists: time until the picked choice is on screen (and stays)
  const pick = (label, value) => p.evaluate(async ({ label, value }) => {
    const el = document.querySelector(`select[aria-label="${label}"]`); if (!el) return { text: label, ms: -1 };
    const v = value === '*' ? Array.from(el.options).map((o) => o.value).find((x) => x !== 'ALL' && x !== el.value) : value;
    const t0 = performance.now(); el.value = v; el.dispatchEvent(new Event('change', { bubbles: true }));
    let firstOk = -1; const end = t0 + 3000;
    await new Promise((res) => { const chk = () => { const okNow = el.value === v; if (okNow && firstOk < 0) firstOk = performance.now(); if (!okNow) firstOk = -1;
      if (performance.now() > end || (firstOk > 0 && performance.now() - firstOk > 400)) res(); else requestAnimationFrame(chk); }; requestAnimationFrame(chk); });
    await new Promise((r) => setTimeout(r, 500));
    return { text: label + ' -> ' + v, ms: firstOk < 0 ? -1 : Math.round(firstOk - t0), stays: el.value === v };
  }, { label, value });
  out.push(await pick('Filter by performance status', 'Meet Target'));
  out.push(await pick('Filter by performance status', 'ALL'));
  out.push(await pick('Filter table by task sub-category', '*'));
  out.push(await pick('Filter table by task sub-category', 'ALL'));
  console.log(JSON.stringify(out));
  console.log('errors', errs.length, errs.slice(0, 2).join(' | '));
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
