import React, { useEffect, useMemo, useState } from 'react';
import { format, parseISO, startOfMonth } from 'date-fns';
import { IndianRupee, Layers, Trophy, AlertTriangle, RefreshCw, Download, ChevronDown, ChevronRight, Info } from 'lucide-react';
import { supabase } from '../../lib/supabase/client';
import { useHrSettings, friendlyError, cleanDbMessage } from '../../lib/hr';
import { money, monthRange } from '../../lib/format';
import { PageHeader, Card, Stat, Button, Badge, EmptyState, Alert, Loading, MonthPicker, Avatar, useToast, useConfirm } from '../../components/ui';

/**
 * Admin only: revenue each employee generated, from tasks the social team posted.
 * Amount per post = client's price for that creative × quantity (recorded by the database at posting).
 */
export default function TeamRevenue() {
  const { settings } = useHrSettings();
  const toast = useToast();
  const confirm = useConfirm();
  const [month, setMonth] = useState(startOfMonth(new Date()));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null);
  const [repricing, setRepricing] = useState(false);
  const currency = settings.currency || 'INR';
  const { startStr, endStr } = monthRange(month);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [b, p, sal, c, t] = await Promise.all([
        supabase.from('social_post_billing').select('*').gte('posted_on', startStr).lte('posted_on', endStr).order('posted_on', { ascending: false }),
        supabase.from('profiles').select('id, full_name, designation, role, status'),
        supabase.from('employee_salaries').select('employee_id, monthly_salary'),
        supabase.from('fin_clients').select('id, name'),
        supabase.from('social_content_types').select('id, name, kind'),
      ]);
      for (const r of [b, p, c, t]) if (r.error) throw r.error;
      const taskIds = [...new Set((b.data || []).map((x) => x.task_id).filter(Boolean))];
      const tk = taskIds.length
        ? await supabase.from('daily_tasks').select('id, title, status').in('id', taskIds)
        : { data: [] };
      setData({
        billing: b.data || [],
        people: Object.fromEntries((p.data || []).map((x) => [x.id, x])),
        salaries: Object.fromEntries((sal.data || []).map((x) => [x.employee_id, Number(x.monthly_salary)])),
        clients: Object.fromEntries((c.data || []).map((x) => [x.id, x.name])),
        types: Object.fromEntries((t.data || []).map((x) => [x.id, x])),
        tasks: Object.fromEntries((tk.data || []).map((x) => [x.id, x])),
      });
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [startStr]);

  const report = useMemo(() => {
    if (!data) return null;
    const by = {};
    let flagged = 0;
    let unpriced = 0;
    for (const row of data.billing) {
      const task = row.task_id ? data.tasks[row.task_id] : null;
      // a task that was un-approved after posting is not counted
      const valid = !task || task.status === 'approved';
      if (!valid) flagged += 1;
      if (valid && Number(row.rate) === 0) unpriced += 1;
      const id = row.employee_id || 'unknown';
      const e = (by[id] ||= { id, revenue: 0, units: 0, design: 0, video: 0, other: 0, items: [], clients: {} });
      const kind = data.types[row.type_id]?.kind || 'other';
      e.items.push({ ...row, task, valid, kind });
      if (!valid) continue;
      e.revenue += Number(row.amount);
      e.units += row.quantity;
      e[kind] = (e[kind] || 0) + row.quantity;
      const cn = data.clients[row.client_id] || 'Unknown client';
      const cl = (e.clients[cn] ||= { units: 0, revenue: 0 });
      cl.units += row.quantity;
      cl.revenue += Number(row.amount);
    }
    const rows = Object.values(by)
      .map((e) => {
        const person = data.people[e.id];
        const salary = data.salaries[e.id] || 0;
        return { ...e, person, salary, ratio: salary > 0 ? e.revenue / salary : null };
      })
      .sort((a, b) => b.revenue - a.revenue);
    const total = rows.reduce((s, r) => s + r.revenue, 0);
    const units = rows.reduce((s, r) => s + r.units, 0);
    return { rows, total, units, flagged, unpriced };
  }, [data]);

  const reprice = async () => {
    const ok = await confirm({
      title: `Re-price ${format(month, 'MMMM')}?`,
      message: 'Every post this month will be recalculated with the current client prices. Use this after changing prices.',
      confirmLabel: 'Re-price',
    });
    if (!ok) return;
    setRepricing(true);
    const { data: n, error: err } = await supabase.rpc('social_reprice_month', { p_month: startStr });
    setRepricing(false);
    if (err) return toast(cleanDbMessage(err), 'error');
    toast(`${n} post${n === 1 ? '' : 's'} re-priced`);
    load();
  };

  const exportCsv = () => {
    const lines = [['Employee', 'Date', 'Client', 'Task', 'Creative', 'Qty', 'Price', 'Amount', 'Counted'].join(',')];
    for (const r of report.rows) {
      for (const it of r.items) {
        lines.push(
          [r.person?.full_name || 'Unknown', it.posted_on, data.clients[it.client_id] || '', it.task?.title || '', data.types[it.type_id]?.name || '', it.quantity, it.rate, it.amount, it.valid ? 'yes' : 'no (task not approved)']
            .map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`)
            .join(','),
        );
      }
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `team-revenue-${format(month, 'yyyy-MM')}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const top = report?.rows[0];

  return (
    <div className="stack">
      <PageHeader
        title="Team Revenue"
        subtitle="Revenue each person created, from their tasks posted for clients. Admin only."
        actions={
          <>
            <MonthPicker value={month} onChange={setMonth} />
            <Button icon={RefreshCw} loading={repricing} onClick={reprice}>Re-price month</Button>
            <Button icon={Download} onClick={exportCsv} disabled={!report?.rows.length}>CSV</Button>
          </>
        }
      />

      {error && <Alert>{error}</Alert>}

      {loading || !report ? (
        <Loading />
      ) : (
        <>
          <div className="grid-stats">
            <Stat label="Revenue created" value={money(report.total, currency)} sub={format(month, 'MMMM yyyy')} icon={IndianRupee} tone="green" />
            <Stat label="Creatives posted" value={report.units} sub={`${report.rows.length} contributor${report.rows.length === 1 ? '' : 's'}`} icon={Layers} tone="blue" />
            <Stat label="Top contributor" value={top ? top.person?.full_name?.split(' ')[0] || '—' : '—'} sub={top ? money(top.revenue, currency) : 'No posts yet'} icon={Trophy} tone="amber" />
            <Stat label="Posts without a price" value={report.unpriced} sub="Billed at ₹0 — set client prices" icon={AlertTriangle} tone="red" />
          </div>

          {report.unpriced > 0 && (
            <Alert tone="amber" icon={Info}>
              {report.unpriced} post{report.unpriced > 1 ? 's were' : ' was'} billed at ₹0 because the client has no price for that creative. Set prices in Social Media → Settings, then press “Re-price month”.
            </Alert>
          )}
          {report.flagged > 0 && (
            <Alert tone="blue" icon={Info}>
              {report.flagged} posted task{report.flagged > 1 ? 's are' : ' is'} no longer approved and {report.flagged > 1 ? 'are' : 'is'} not counted.
            </Alert>
          )}

          <Card title="By employee" subtitle="Tap a person to see what they delivered" pad={false}>
            {report.rows.length === 0 ? (
              <EmptyState icon={Layers} title="Nothing posted this month" text="Revenue appears when the social media manager posts tasks for clients." />
            ) : (
              <div className="list">
                {report.rows.map((r) => {
                  const isOpen = open === r.id;
                  const share = report.total ? (r.revenue / report.total) * 100 : 0;
                  return (
                    <div key={r.id} className="rev-block">
                      <button type="button" className="rev-row" onClick={() => setOpen(isOpen ? null : r.id)} aria-expanded={isOpen}>
                        <Avatar name={r.person?.full_name || '?'} />
                        <div className="rev-main">
                          <div className="list-title">{r.person?.full_name || 'Unknown employee'}</div>
                          <div className="list-sub">
                            {r.person?.designation || ''}
                            {r.design ? ` · ${r.design} design` : ''}
                            {r.video ? ` · ${r.video} video` : ''}
                            {r.other ? ` · ${r.other} other` : ''}
                          </div>
                          <div className="progress" style={{ height: 6, marginTop: 8, maxWidth: 360 }}>
                            <span style={{ width: `${share}%`, background: 'var(--brand)' }} />
                          </div>
                        </div>
                        <div className="rev-nums">
                          <div className="strong tabular" style={{ fontSize: 17 }}>{money(r.revenue, currency)}</div>
                          <div className="xs muted">
                            {r.ratio !== null ? (
                              <>
                                <span className={r.ratio >= 1 ? 'text-green strong' : 'text-amber strong'}>
                                  {r.ratio >= 1 ? `${r.ratio.toFixed(1)}×` : `${Math.round(r.ratio * 100)}% of`}
                                </span>{' '}
                                salary ({money(r.salary, currency)})
                              </>
                            ) : (
                              'No salary set'
                            )}
                          </div>
                        </div>
                        {isOpen ? <ChevronDown size={18} color="var(--muted)" /> : <ChevronRight size={18} color="var(--muted)" />}
                      </button>

                      {isOpen && (
                        <div className="rev-detail">
                          <div className="rev-clients">
                            {Object.entries(r.clients)
                              .sort((a, b) => b[1].revenue - a[1].revenue)
                              .map(([name, v]) => (
                                <span key={name} className="soc-chip">
                                  {name}: {v.units} · {money(v.revenue, currency)}
                                </span>
                              ))}
                          </div>
                          <div className="table-wrap">
                            <table className="table responsive">
                              <thead>
                                <tr>
                                  <th>Posted</th>
                                  <th>Client</th>
                                  <th>Task</th>
                                  <th>Creative</th>
                                  <th className="num">Qty × price</th>
                                  <th className="num">Amount</th>
                                </tr>
                              </thead>
                              <tbody>
                                {r.items.map((it) => (
                                  <tr key={it.log_id} style={it.valid ? undefined : { opacity: 0.5 }}>
                                    <td data-label="Posted">{format(parseISO(it.posted_on), 'dd MMM')}</td>
                                    <td data-label="Client">{data.clients[it.client_id] || '—'}</td>
                                    <td data-label="Task">
                                      {it.task?.title || '—'} {!it.valid && <Badge tone="red">Not approved</Badge>}
                                    </td>
                                    <td data-label="Creative">{data.types[it.type_id]?.name || '—'}</td>
                                    <td data-label="Qty × price" className="num">
                                      {it.quantity} × {Number(it.rate) ? money(it.rate, currency) : <span className="text-red">no price</span>}
                                    </td>
                                    <td data-label="Amount" className="num strong">{money(it.amount, currency)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
