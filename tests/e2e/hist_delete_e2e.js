// (3 Dec 2026) Merchant History: a Super Admin deletes records (one from the detail panel, several with tick boxes);
// each deletion writes a "Merchant History Deleted" line to the Audit Trail. Stand-in Supabase API only (no live data).
// Also: Staff Directory -> Merchant Visit Staff has a "No." column.
// Run against a built dist/ (stand-in URL) served on 127.0.0.1:8500 (node tests/e2e/serve-dist.cjs).
const S = require('./lib/standin.js');
const { chromium, B, sleep } = S;
let fails = 0; const ok = (c, m, x) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (!c && x !== undefined ? ' ' + JSON.stringify(x).slice(0, 300) : '')); if (!c) fails++; };
const IGNORE = /WebSocket connection to .*realtime|Failed to load resource|ERR_TUNNEL|net::ERR/;

const hist = [];
for (let i = 1; i <= 5; i++) hist.push({ record_id: 'MREC-2026111' + i + '-T' + i, merchant_name: 'Shop ' + i, merchant_phone: '012000' + i, address: '', mid: String(626102300013900 + i), tid: '0001390' + i,
  serial: '0007800' + (4460 + i), device_type: 'Sound Box', model: 'Q161 Pro', branch_id: '101', branch_name: 'Branch 101', installed_date: '2026-10-26', returned_date: '2026-11-1' + i,
  return_reason: 'Returned by Merchant', status: 'Terminated', installed_by_staff: 'PP 1 (21001)', returned_by_staff: 'PP 2 (21002)', handled_by_staff: 'PP 2 (21002)', created_at: '2026-11-10T00:00:00Z' });
const deletes = []; const audits = [];
const mvStaff = [1, 2, 3].map((i) => ({ staff_id: String(21000 + i), name: 'PP ' + i, branch_text: '101 Branch', branch_id: '101', supervisor: '', region: 'Phnom Penh', active: true, manager: false, zone_lead: false, in_sheet: true }));
const json = (route, code, o) => route.fulfill({ status: code, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range', 'content-range': '0-' + (Array.isArray(o) ? o.length : 1) + '/*' }, body: JSON.stringify(o) });
async function api(route) {
  const req = route.request(), url = new URL(req.url()), path = url.pathname;
  if (path === '/rest/v1/historical_merchants') {
    if (req.method() === 'DELETE') {
      const m = /^in\.\((.*)\)$/.exec(url.searchParams.get('record_id') || '');
      const ids = m ? m[1].split(',').map((x) => x.replace(/^"|"$/g, '')) : [];
      deletes.push(ids);
      const gone = hist.filter((h) => ids.includes(h.record_id));
      gone.forEach((g) => hist.splice(hist.indexOf(g), 1));
      return json(route, 200, gone.map((g) => ({ record_id: g.record_id })));
    }
    if (req.method() === 'GET') return json(route, 200, hist.slice());
  }
  if (path === '/rest/v1/audit_logs' && req.method() === 'POST') { const b = JSON.parse(req.postData() || '[]'); (Array.isArray(b) ? b : [b]).forEach((x) => audits.push(x)); return json(route, 201, []); }
  if (path === '/rest/v1/rpc/mv_staff_list') return json(route, 200, { staff: mvStaff, state: {} });
  return S.api(route);
}

(async () => {
  const b = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const ctx = await b.newContext({ viewport: { width: 1600, height: 1000 } }); await ctx.route(B + '/**', api);
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (x) => { if (x.type() === 'error' && !IGNORE.test(x.text())) errs.push(x.text()); });
  await p.goto('http://127.0.0.1:' + (process.env.DIST_PORT || '8500') + '/index.html');
  await p.waitForSelector('#empId', { state: 'visible' }); await p.fill('#empId', '8986'); await p.fill('#pw', 'Secret123'); await p.click('button[type=submit]');
  await p.waitForFunction(() => /Dashboard/.test(document.body.innerText), null, { timeout: 30000 }); await sleep(1500);

  await p.locator('aside, nav').getByText('Merchant History', { exact: true }).first().click();
  await p.waitForFunction(() => /Shop 1/.test(document.querySelector('main')?.innerText || ''), null, { timeout: 30000 }); await sleep(800);
  const rows = () => p.locator('main tbody tr').filter({ hasText: 'Shop' });
  ok(await rows().count() === 5, '5 records listed');

  // one record from the detail panel
  await rows().filter({ hasText: 'Shop 1' }).getByRole('button', { name: 'Details' }).click(); await sleep(600);
  const del = p.locator('[data-hist-delete]');
  ok(await del.count() === 1, 'detail panel: "Delete record" (Super Admin)');
  await del.click(); await sleep(300);
  const dlg = p.locator('[data-hist-delete-dialog]');
  ok(await dlg.count() === 1 && /Delete 1 Merchant History record permanently/.test(await dlg.innerText()), 'confirm dialog for 1 record');
  const confirmBtn = dlg.getByRole('button', { name: /Delete permanently/ });
  ok(await confirmBtn.isDisabled(), 'needs DELETE typed first');
  await dlg.locator('input').first().fill('Test entry');
  await dlg.getByLabel('Type DELETE to confirm').fill('delete'); await confirmBtn.click(); await sleep(1200);
  ok(JSON.stringify(deletes[0]) === JSON.stringify(['MREC-20261111-T1']), 'server delete for MREC-20261111-T1', deletes);
  ok(await rows().count() === 4 && !(await p.locator('main').innerText()).includes('Shop 1'), 'record gone from the list; panel closed');
  ok(audits.length === 1 && audits[0].title === 'Merchant History Deleted' && /Reason: Test entry/.test(audits[0].detail) && audits[0].target === 'MREC-20261111-T1', 'Audit Trail line with the reason', audits);

  // several with tick boxes
  await p.getByRole('button', { name: 'Select MREC-20261112-T2' }).click();
  await p.getByRole('button', { name: 'Select MREC-20261113-T3' }).click(); await sleep(300);
  const bar = p.locator('[data-hist-selection]');
  ok(/2 Selected/.test(await bar.innerText()), 'selection bar: 2 selected');
  await bar.getByRole('button', { name: /Delete 2 permanently/ }).click(); await sleep(300);
  await dlg.getByLabel('Type DELETE to confirm').fill('DELETE'); await dlg.getByRole('button', { name: /Delete permanently/ }).click(); await sleep(1200);
  ok(deletes.length === 2 && deletes[1].length === 2, 'one server call for the 2 records', deletes);
  ok(await rows().count() === 2 && await bar.count() === 0, '2 records left; selection cleared');
  ok(audits.length === 3, '2 more Audit Trail lines', audits.length);
  await sleep(3000);
  ok(await rows().count() === 2, 'deleted records do not come back');

  // Merchant Visit Staff: No. column
  await p.locator('aside, nav').getByText('Staff Directory', { exact: true }).first().click(); await sleep(1200);
  await p.getByText('Merchant Visit Staff', { exact: false }).first().click().catch(() => {}); await sleep(1200);
  const nos = await p.locator('[data-mv-staff-no]').allInnerTexts();
  ok(nos.length === 3 && nos.join(',') === '1,2,3', 'Merchant Visit Staff: No. 1, 2, 3', nos);

  ok(errs.length === 0, 'no page errors', errs.slice(0, 3));
  await b.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
