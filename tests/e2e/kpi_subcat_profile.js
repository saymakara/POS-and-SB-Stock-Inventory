// (29 Nov 2026) KPI Performance -> Sub-Category breakdown: time from a category tap until the tab shows selected and the
// next frame is painted, plus the longest main-thread task. Run like the other e2e tests (dist on :8500).
process.env.N_DEV = process.env.N_DEV || '300';
const S = require('./lib/standin.js');
const { chromium, B, sleep } = S;
(async () => {
  const b = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); await ctx.route(B + '/**', S.api);
  const p = await ctx.newPage();
  if (process.env.CPU) { const c = await ctx.newCDPSession(p); await c.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.CPU) }); }
  await p.goto('http://127.0.0.1:8500/index.html'); await p.waitForSelector('#empId');
  await p.fill('#empId', '8986'); await p.fill('#pw', 'Secret123'); await p.click('button[type=submit]');
  await p.waitForFunction(() => /Dashboard/.test(document.body.innerText), null, { timeout: 20000 }); await sleep(1500);
  await p.locator('aside').first().getByText('KPI Performance', { exact: true }).click(); await sleep(2500);
  const btn = p.getByRole('button', { name: /sub-category tasks/i }); if (await btn.count()) { await btn.click(); await sleep(800); }
  const res = [];
  for (const cat of ['KHQR', 'Sound Box', 'Credit Card', 'POS Terminal', 'Merchant Visit', 'All', 'KHQR', 'All']) {
    const r = await p.evaluate(async (cat) => {
      const track = document.querySelector('[aria-label="Filter tasks by category"]');
      const tab = Array.from(track.querySelectorAll('[role=tab]')).find((t) => new RegExp('^' + cat, 'i').test(t.textContent.trim()));
      let longest = 0; const po = new PerformanceObserver((l) => l.getEntries().forEach((e) => { longest = Math.max(longest, e.duration); })); po.observe({ entryTypes: ['longtask'] });
      const t0 = performance.now(); tab.click();
      await new Promise((res) => { const chk = () => (tab.getAttribute('aria-selected') === 'true' ? requestAnimationFrame(() => res()) : requestAnimationFrame(chk)); chk(); });
      const selected = performance.now() - t0;
      await new Promise((r) => setTimeout(r, 400)); po.disconnect();
      return { cat, selectedMs: Math.round(selected), longestTask: Math.round(longest) };
    }, cat);
    res.push(r);
  }
  console.log(JSON.stringify(res));
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
