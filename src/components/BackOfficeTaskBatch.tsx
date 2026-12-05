/**
 * (5 Dec 2026) Settings -> KPI Points & Rules -> Add KPI Task -> "Back Office task": add MANY Back Office tasks at once.
 * One row per task (name, category, description, points, unit); "Add row" or paste a list (one task per line, optional
 * points after a comma / semicolon / tab) and ONE Save creates them all. Each task gets its code from its name
 * (MV_HO_<NAME>) exactly as before; a name already in the matrix or twice in the list is shown and not saved. A row that
 * fails to save stays in the list with its reason, so it can be saved again; the ones saved leave the list.
 */
import React, { useMemo, useRef, useState } from 'react';
import { Loader2, Plus, Save, Trash2 } from 'lucide-react';
import { saveKpiRuleOnServer, type KpiCategory, type KpiPointRule } from '../services/kpiService';
import { hoTaskCode, HO_REGION_LABEL, type HoRegion } from '../services/hoSupportService';

const CATS: KpiCategory[] = ['POS Terminal', 'Sound Box', 'KHQR', 'Credit Card', 'Merchant Visit', 'Other'];
const MAX_ROWS = 50;
const CELL = 'w-full px-2.5 py-1.5 text-xs rounded-lg border bg-white outline-none focus:border-[#1e5b88]';

interface Row { id: number; name: string; cat: KpiCategory; desc: string; pts: string; unit: string; err?: string }

export interface BackOfficeTaskBatchProps {
  /** the codes already in the matrix (a name giving one of them is refused) */
  existingCodes: Set<string>;
  /** (5 Dec 2026) the tab it is added on: the tasks are for that region's portal users only */
  region?: HoRegion;
  defaultCategory: KpiCategory;
  onSaved: (r: KpiPointRule) => void;
  onClose: () => void;
  toast: (m: string) => void;
}

/** "Name, 2.5" / "Name;2.5" / "Name<TAB>2.5" / "Name" -> name and points ('' = keep the row's points). */
export function parseBoLine(line: string): { name: string; pts: string } {
  const m = /^(.*?)(?:[\t;,]\s*(\d+(?:\.\d+)?)\s*(?:pts?)?)?\s*$/i.exec(String(line || '').trim());
  return { name: (m ? m[1] : line).trim(), pts: m && m[2] ? m[2] : '' };
}

export const BackOfficeTaskBatch: React.FC<BackOfficeTaskBatchProps> = ({ existingCodes, region = 'PP', defaultCategory, onSaved, onClose, toast }) => {
  const seq = useRef(1);
  const blank = (from?: Row): Row => ({ id: seq.current++, name: '', cat: from?.cat || defaultCategory, desc: '', pts: from?.pts || '5', unit: from?.unit || 'per task' });
  const [rows, setRows] = useState<Row[]>(() => [blank()]);
  const [saving, setSaving] = useState(false);

  const set = (id: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch, err: undefined } : r)));
  const addRow = () => setRows((rs) => (rs.length >= MAX_ROWS ? rs : [...rs, blank(rs[rs.length - 1])]));
  const removeRow = (id: number) => setRows((rs) => (rs.length <= 1 ? [blank(rs[0])] : rs.filter((r) => r.id !== id)));

  // a list pasted into a name box: one row per line
  const onPasteName = (id: number, e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) return;
    e.preventDefault();
    setRows((rs) => {
      const at = rs.findIndex((r) => r.id === id);
      const base = rs[at];
      const made = lines.slice(0, MAX_ROWS).map((l, i) => {
        const p = parseBoLine(l);
        return { ...(i === 0 ? base : blank(base)), name: p.name, pts: p.pts || base.pts, err: undefined };
      });
      return [...rs.slice(0, at), ...made, ...rs.slice(at + 1)].slice(0, MAX_ROWS);
    });
  };

  // what each row would be, and why it cannot be saved
  const checked = useMemo(() => {
    const first = new Map<string, number>();                       // the first row of each name is kept; later copies are flagged
    rows.forEach((r, i) => { const c = hoTaskCode(r.name, region); if (c && !first.has(c)) first.set(c, i); });
    return rows.map((r, i) => {
      const code = hoTaskCode(r.name, region);
      const pts = Number(r.pts);
      let problem = '';
      if (!r.name.trim()) problem = '';
      else if (!code) problem = 'Use letters or digits in the name.';
      else if (existingCodes.has(code)) problem = 'Already in the matrix.';
      else if (first.get(code) !== i) problem = 'Already in this list above.';
      else if (r.pts.trim() === '' || !Number.isFinite(pts) || pts < 0) problem = 'Points: 0 or more.';
      return { row: r, code, problem: r.err || problem, empty: !r.name.trim() };
    });
  }, [rows, existingCodes, region]);
  const ready = checked.filter((c) => !c.empty && !c.problem);
  const blocked = checked.filter((c) => !c.empty && c.problem);

  const saveAll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready.length || saving) return;
    setSaving(true);
    const results = await Promise.allSettled(ready.map((c) => saveKpiRuleOnServer({
      code: c.code, category: c.row.cat, subCategory: c.row.name.trim(), description: c.row.desc.trim(),
      points: Math.max(0, Number(c.row.pts) || 0), unit: c.row.unit.trim() || 'per task', active: true, sortOrder: 200,
    })));
    const savedIds = new Set<number>(), errs = new Map<number, string>();
    results.forEach((res, i) => {
      const id = ready[i].row.id;
      if (res.status === 'fulfilled') { savedIds.add(id); onSaved(res.value); }
      else errs.set(id, `Not saved: ${res.reason instanceof Error ? res.reason.message : String(res.reason)}`);
    });
    setRows((rs) => {
      const left = rs.filter((r) => !savedIds.has(r.id)).map((r) => (errs.has(r.id) ? { ...r, err: errs.get(r.id) } : r));
      return left.length ? left : [blank(rs[rs.length - 1])];
    });
    setSaving(false);
    if (savedIds.size) toast(`Added ${savedIds.size} Back Office task${savedIds.size === 1 ? '' : 's'}. ${HO_REGION_LABEL[region]} users see ${savedIds.size === 1 ? 'it' : 'them'} in My Daily KPI.`);
    if (errs.size) toast(`${errs.size} task${errs.size === 1 ? '' : 's'} not saved – see the list.`);
    if (savedIds.size && !errs.size && !blocked.length) onClose();
  };

  return (
    <form onSubmit={saveAll} className="mt-1" data-kpi-bo-batch>
      <p className="text-[11.5px] text-slate-500 mb-2">
        One row per task. Tip: paste a list into a name box – one task per line, points after a comma (e.g. <span className="font-mono">Stock count, 2</span>).
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-left text-xs border-collapse">
          <thead>
            <tr className="text-[11px] text-slate-600">
              <th className="py-1 pr-2 w-8">#</th>
              <th className="py-1 pr-2">Task name</th>
              <th className="py-1 pr-2 w-[140px]">Category</th>
              <th className="py-1 pr-2">Description / Rule</th>
              <th className="py-1 pr-2 w-[90px]">KPI Points</th>
              <th className="py-1 pr-2 w-[100px]">Unit</th>
              <th className="py-1 w-8" />
            </tr>
          </thead>
          <tbody>
            {checked.map((c, i) => (
              <React.Fragment key={c.row.id}>
                <tr data-kpi-bo-row={i}>
                  <td className="py-1 pr-2 text-slate-400 tabular-nums">{i + 1}</td>
                  <td className="py-1 pr-2">
                    <input value={c.row.name} onChange={(e) => set(c.row.id, { name: e.target.value })} onPaste={(e) => onPasteName(c.row.id, e)}
                      placeholder="e.g. Review sticker acceptance" aria-label={`Task name ${i + 1}`} maxLength={120}
                      className={`${CELL} ${c.problem ? 'border-rose-300' : 'border-slate-200'}`} />
                  </td>
                  <td className="py-1 pr-2">
                    <select value={c.row.cat} onChange={(e) => set(c.row.id, { cat: e.target.value as KpiCategory })} aria-label={`Category ${i + 1}`} className={`${CELL} border-slate-200`}>
                      {CATS.map((k) => <option key={k} value={k}>{k === 'Other' ? 'Back Office' : k}</option>)}
                    </select>
                  </td>
                  <td className="py-1 pr-2">
                    <input value={c.row.desc} onChange={(e) => set(c.row.id, { desc: e.target.value })} placeholder="How this task is verified" aria-label={`Description ${i + 1}`} className={`${CELL} border-slate-200`} />
                  </td>
                  <td className="py-1 pr-2">
                    <input type="number" step="0.1" min="0" value={c.row.pts} onChange={(e) => set(c.row.id, { pts: e.target.value })} aria-label={`Points ${i + 1}`} className={`${CELL} border-slate-200 text-right tabular-nums`} />
                  </td>
                  <td className="py-1 pr-2">
                    <input value={c.row.unit} onChange={(e) => set(c.row.id, { unit: e.target.value })} aria-label={`Unit ${i + 1}`} className={`${CELL} border-slate-200`} />
                  </td>
                  <td className="py-1 text-right">
                    <button type="button" onClick={() => removeRow(c.row.id)} aria-label={`Remove row ${i + 1}`} disabled={saving}
                      className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer disabled:opacity-40"><Trash2 className="w-3.5 h-3.5" /></button>
                  </td>
                </tr>
                {(c.problem || c.code) && !c.empty && (
                  <tr><td />
                    <td colSpan={6} className={`pb-1 text-[11px] ${c.problem ? 'text-rose-600' : 'text-slate-400'}`} data-kpi-bo-row-note={i}>
                      {c.problem || <span className="font-mono">{c.code}</span>}
                    </td>
                  </tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={addRow} disabled={saving || rows.length >= MAX_ROWS} className="btn btn-secondary text-xs py-1.5 px-3" data-kpi-bo-add-row>
          <Plus className="w-3.5 h-3.5" /> Add row
        </button>
        <div className="flex items-center gap-2">
          <span className="text-[11.5px] text-slate-600" data-kpi-bo-count>
            {ready.length} task{ready.length === 1 ? '' : 's'} ready{blocked.length ? ` · ${blocked.length} to fix` : ''}
          </span>
          <button type="submit" disabled={!ready.length || saving} className="btn btn-primary text-xs py-1.5 px-3 justify-center" data-kpi-bo-save>
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Save {ready.length > 1 ? `all ${ready.length}` : ''}
          </button>
          <button type="button" onClick={onClose} disabled={saving} className="btn btn-secondary text-xs py-1.5 px-2.5">Cancel</button>
        </div>
      </div>
    </form>
  );
};
