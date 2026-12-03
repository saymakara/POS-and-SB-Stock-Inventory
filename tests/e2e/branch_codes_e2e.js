// (3 Dec 2026) Branch Codes follows the Phnom Penh staff of Merchant Visit Staff, not the portal accounts.
// Live situation reproduced against the stand-in Supabase API (never touches live data): no stock, portal accounts at
// Head Office only, Merchant Visit staff spread over the Phnom Penh branches (+ Regional staff, who never count here).
// Run against a built dist/ (stand-in URL) served on 127.0.0.1:8500 (node tests/e2e/serve-dist.cjs).
const S = require('./lib/standin.js');
const { chromium, B, sleep } = S;
let fails = 0; const ok = (c, m, x) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (!c && x !== undefined ? ' ' + JSON.stringify(x).slice(0, 300) : '')); if (!c) fails++; };
const IGNORE = /WebSocket connection to .*realtime|Failed to load resource|ERR_TUNNEL|net::ERR/;

S.state.devices.length = 0;                                                 // stock cleared, as on live
S.state.reqs.length = 0;
S.STAFF.length = 0;                                                         // the "1st login" accounts were removed
for (let i = 0; i < 12; i++) S.STAFF.push({ user_id: 'u-ho' + i, emp_id: String(9000 + i), name: 'HO Admin' + i, role: 'ADMIN', branch_id: '100', position: 'Officer', contact: null, active: true, must_change_password: false, updated_at: '2026-12-01T00:00:00Z' });

const m = (id, name, br, region, extra) => Object.assign({ staff_id: id, name, branch_text: br + ' Branch', branch_id: br, supervisor: '', region, active: true, manager: false, zone_lead: false, in_sheet: true, telegram: null }, extra || {});
const mvStaff = [
  m('8986', 'SAY Chanmakara', '100', 'Phnom Penh', { manager: true }),
  m('21001', 'PP One', '101', 'Phnom Penh'), m('21002', 'PP Two', '101', 'Phnom Penh', { zone_lead: true }), m('21003', 'PP Three', '101', 'Phnom Penh'),
  m('21004', 'PP Four', '102', 'Phnom Penh'),
  m('21005', 'PP Five', '135', 'Phnom Penh'),                               // a branch the stand-in list does not have: not shown
  m('21006', 'PP Gone', '103', 'Phnom Penh', { in_sheet: false }),          // left the Staff tab: branch 103 not shown
  m('21007', 'PP Inactive', '104', 'Phnom Penh', { active: false }),        // inactive: branch 104 not shown
  m('31001', 'Reg One', '401', 'Regional'),                                 // Regional: never on Branch Codes
];
const json = (route, code, o) => route.fulfill({ status: code, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range' }, body: JSON.stringify(o) });
async function api(route) {
  const req = route.request(), path = new URL(req.url()).pathname;
  if (path === '/rest/v1/rpc/mv_staff_list') return json(route, 200, { staff: mvStaff, state: { last_sync_at: '2026-12-03T01:00:00Z', last_count: mvStaff.length } });
  if (path === '/rest/v1/branches' && req.method() === 'GET') {
    return json(route, 200, S.BR.map((id) => ({ id, code: id, name: id === '100' ? 'Head Office' : 'Branch ' + id, region: 'Phnom Penh' }))
      .concat([{ id: '401', code: '401', name: 'Preah Sihanouk Provincial Branch', region: 'Provincial' }]));
  }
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

  await p.locator('aside, nav').getByText('Branch Codes', { exact: true }).first().click();
  await p.waitForFunction(() => /Branch Codes Inventory Table/.test(document.querySelector('main')?.innerText || ''), null, { timeout: 30000 }); await sleep(1200);
  const rows = p.locator('main tbody tr').filter({ has: p.locator('td') });
  const codes = (await rows.evaluateAll((trs) => trs.map((tr) => (tr.innerText.match(/\b(\d{3})\b/g) || []))))
    .map((a) => a.find((c) => /^(100|1\d\d|801|901|4\d\d)$/.test(c))).filter(Boolean);
  ok(JSON.stringify([...new Set(codes)].sort()) === JSON.stringify(['100', '101', '102']), 'Branch Codes: Head Office, 101, 102 (branches with active Phnom Penh Merchant Visit staff)', codes);
  const main = await p.locator('main').innerText();
  ok(/\b3 Branches\b|·\s*3 Branches/i.test(main) || /3 Branches/.test(main), 'header: 3 Branches', main.slice(0, 400));
  ok(!/Preah Sihanouk/.test(main), 'Regional branch not on Branch Codes');
  const r101 = rows.filter({ hasText: 'Branch 101' }).first();
  ok(/\b3\b/.test((await r101.innerText()).replace(/\s+/g, ' ')), 'Branch 101: 3 staff (Merchant Visit Staff)', await r101.innerText());
  await r101.locator('td').first().click(); await sleep(600);
  const exp = await p.locator('main').innerText();
  ok(/PP One/.test(exp) && /PP Two/.test(exp) && /PP Three/.test(exp) && /21002/.test(exp), 'Branch 101 expanded: its Merchant Visit staff with Staff IDs');
  ok(!/HO Admin/.test(exp.split('Branch 101')[1] || ''), 'Head Office accounts not listed under Branch 101');
  const kpiCard = await p.locator('main').innerText();
  ok(/CONNECTED BRANCHES\s*3/i.test(kpiCard) || /Connected Branches\s*3/i.test(kpiCard), 'card: Connected Branches 3', kpiCard.slice(0, 300));

  ok(errs.length === 0, 'no page errors', errs.slice(0, 3));
  await b.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
