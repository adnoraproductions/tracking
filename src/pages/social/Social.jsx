import React, { useEffect, useMemo, useState } from 'react';
import { format, parseISO, startOfMonth, endOfMonth } from 'date-fns';
import {
  Megaphone, LayoutDashboard, PencilLine, Settings2, Minus, Plus, Search, Package, Send, Layers, Sparkles, Archive, Trash2, ExternalLink, Lock, ChevronRight,
  ClipboardList,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { supabase } from '../../lib/supabase/client';
import { friendlyError, cleanDbMessage } from '../../lib/hr';
import { canUseSocial, fetchSocialMonth, buildReport, PLATFORMS } from '../../lib/social';
import { ymd } from '../../lib/format';
import {
  PageHeader, Card, Stat, Button, Badge, Segmented, EmptyState, Alert, Loading, Modal, Field, MonthPicker, Avatar, Progress, useToast, useConfirm,
} from '../../components/ui';
import TaskPicker from './TaskPicker';

export default function Social() {
  const { isAdmin } = useAuth();
  const toast = useToast();
  const [access, setAccess] = useState(null);
  const [tab, setTab] = useState('overview');
  const [month, setMonth] = useState(startOfMonth(new Date()));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [clientId, setClientId] = useState(null);
  const [kind, setKind] = useState('all'); // all | recurring | one_time

  useEffect(() => {
    canUseSocial().then(setAccess);
  }, []);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await fetchSocialMonth(month));
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (access) load();
  }, [access, month]);

  const report = useMemo(() => {
    if (!data) return null;
    const clients = kind === 'all' ? data.clients : data.clients.filter((c) => c.client_type === kind);
    return buildReport({ ...data, clients });
  }, [data, kind]);
  const counts = useMemo(() => {
    const list = (data?.clients || []).filter((c) => c.is_active);
    return { all: list.length, recurring: list.filter((c) => c.client_type === 'recurring').length, one_time: list.filter((c) => c.client_type === 'one_time').length };
  }, [data]);

  if (access === null) return <Loading />;
  if (!access) {
    return (
      <Card>
        <EmptyState icon={Lock} title="No access" text="Ask an admin to add you as a social media manager." />
      </Card>
    );
  }

  const openClient = (id) => {
    setClientId(id);
    setTab('update');
  };

  return (
    <div className="stack">
      <PageHeader
        title="Social Media"
        subtitle="Track what each client's package includes, what's posted, extras and creatives in stock."
        actions={<MonthPicker value={month} onChange={setMonth} />}
      />

      <div className="row-between wrap">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'overview', label: 'Dashboard', icon: LayoutDashboard },
            { value: 'update', label: 'Update postings', icon: PencilLine },
            ...(isAdmin ? [{ value: 'settings', label: 'Settings', icon: Settings2 }] : []),
          ]}
        />
        {tab !== 'settings' && (
          <div className="segmented" role="tablist" aria-label="Client type">
            {[
              ['all', 'All clients'],
              ['recurring', 'Retainers'],
              ['one_time', 'One-time'],
            ].map(([v, l]) => (
              <button key={v} type="button" className={kind === v ? 'active' : ''} onClick={() => setKind(v)}>
                {l} <span className="muted xs">{counts[v]}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {error && <Alert>{error}</Alert>}

      {loading && !data ? (
        <Loading />
      ) : !report ? null : tab === 'overview' ? (
        <Overview report={report} month={month} onOpen={openClient} />
      ) : tab === 'update' ? (
        <UpdatePostings
          report={report}
          data={data}
          setData={setData}
          month={month}
          clientId={clientId}
          setClientId={setClientId}
          toast={toast}
        />
      ) : (
        <div className="stack">
          <CreativePrices types={data.types.filter((t) => t.is_active)} toast={toast} />
          <PostableCategories toast={toast} />
          <SocialSettings types={data.types} toast={toast} reload={load} />
        </div>
      )}
    </div>
  );
}

/* ---------------- Dashboard ---------------- */

function Overview({ report, month, onOpen }) {
  const { totals, clients, types } = report;
  const withPackage = clients.filter((c) => c.hasPackage);
  // Package delivery: how much of what's included has been posted (extras don't count)
  const delivered = totals.quota - totals.remaining;
  const pct = totals.quota ? Math.round((delivered / totals.quota) * 100) : 0;

  const byType = types
    .map((t) => {
      const rows = clients.map((c) => c.rows.find((r) => r.type.id === t.id)).filter(Boolean);
      const s = (k) => rows.reduce((a, r) => a + r[k], 0);
      return { type: t, quota: s('quota'), posted: s('posted'), extra: s('extra'), stock: s('stock') };
    })
    .filter((t) => t.quota || t.posted || t.stock);

  return (
    <div className="stack">
      <div className="grid-stats">
        <Stat label="Posted" value={totals.posted} sub={totals.quota ? `${pct}% of packages delivered (${delivered}/${totals.quota})` : 'No packages set yet'} icon={Send} tone="green" />
        <Stat label="Remaining to post" value={totals.remaining} sub={`${withPackage.length} client${withPackage.length === 1 ? '' : 's'} on a package`} icon={Layers} tone="blue" />
        <Stat label="Extra creatives" value={totals.extra} sub="Posted beyond the package" icon={Sparkles} tone="amber" />
        <Stat label="In stock" value={totals.stock} sub="Created, not posted yet" icon={Archive} tone="violet" />
      </div>

      {byType.length > 0 && (
        <Card title="By content type" subtitle={format(month, 'MMMM yyyy')}>
          <div className="soc-types">
            {byType.map((t) => (
              <div key={t.type.id} className="soc-type">
                <div className="row-between small">
                  <span className="strong">{t.type.name}</span>
                  <span className="tabular">
                    {t.posted}
                    {t.quota ? <span className="muted"> / {t.quota}</span> : null}
                  </span>
                </div>
                <Progress value={t.posted} max={t.quota || t.posted || 1} tone={t.quota && t.posted < t.quota ? 'amber' : ''} />
                <div className="xs muted">
                  {t.extra > 0 ? <span className="text-amber strong">+{t.extra} extra</span> : 'No extras'} · {t.stock} in stock
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card title="Clients" subtitle="Tap a client to update their postings" pad={false}>
        {clients.length === 0 ? (
          <EmptyState icon={Megaphone} title="No clients yet" text="Clients are added by an admin in Finance → Clients." />
        ) : (
          <div className="table-wrap">
            <table className="table responsive">
              <thead>
                <tr>
                  <th>Client</th>
                  <th style={{ minWidth: 170 }}>Package progress</th>
                  <th>Breakdown</th>
                  <th className="num">Left</th>
                  <th className="num">Extra</th>
                  <th className="num">In stock</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {clients.map((c) => (
                  <tr key={c.client.id} onClick={() => onOpen(c.client.id)} style={{ cursor: 'pointer' }}>
                    <td data-label="">
                      <div className="row">
                        <Avatar name={c.client.name} size="sm" />
                        <div style={{ textAlign: 'left' }}>
                          <div className="strong">{c.client.name}</div>
                          <div className="xs muted">{c.client.client_type === 'one_time' ? 'One-time' : 'Retainer'}</div>
                        </div>
                      </div>
                    </td>
                    <td data-label="Progress">
                      {c.hasPackage ? (
                        <div style={{ minWidth: 140 }}>
                          <Progress value={c.posted} max={c.quota} tone={c.posted < c.quota ? 'amber' : ''} />
                          <div className="xs muted" style={{ marginTop: 4 }}>
                            {c.posted} of {c.quota} posted
                          </div>
                        </div>
                      ) : (
                        <span className="xs muted">No package set · {c.posted} posted</span>
                      )}
                    </td>
                    <td data-label="Breakdown">
                      <div className="soc-chips">
                        {c.rows
                          .filter((r) => r.quota || r.posted)
                          .map((r) => (
                            <span key={r.type.id} className={`soc-chip ${r.extra ? 'extra' : r.quota && r.posted >= r.quota ? 'done' : ''}`}>
                              {r.type.name} {r.posted}
                              {r.quota ? `/${r.quota}` : ''}
                            </span>
                          ))}
                      </div>
                    </td>
                    <td data-label="Left" className="num">{c.hasPackage ? c.remaining : '—'}</td>
                    <td data-label="Extra" className="num">{c.extra ? <Badge tone="amber">+{c.extra}</Badge> : '—'}</td>
                    <td data-label="In stock" className="num">{c.stock || '—'}</td>
                    <td data-label="" className="num">
                      <ChevronRight size={16} color="var(--faint)" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

/* ---------------- Quick update ---------------- */

function UpdatePostings({ report, data, setData, month, clientId, setClientId, toast }) {
  const confirm = useConfirm();
  const [q, setQ] = useState('');
  const [editPkg, setEditPkg] = useState(false);
  const [detail, setDetail] = useState(null);
  const [busy, setBusy] = useState(null);
  const [otherFor, setOtherFor] = useState(null); // { type, stage } — "what did you create?" prompt
  const [pickFor, setPickFor] = useState(null); // content type → task picker

  const list = report.clients.filter((c) => !q || c.client.name.toLowerCase().includes(q.toLowerCase()));
  const current = report.clients.find((c) => c.client.id === clientId) || report.clients[0] || null;

  useEffect(() => {
    if (!clientId && report.clients[0]) setClientId(report.clients[0].client.id);
  }, [report]);

  if (!current) {
    return (
      <Card>
        <EmptyState icon={Megaphone} title="No clients yet" text="Clients are added by an admin in Finance → Clients." />
      </Card>
    );
  }

  const isCurrentMonth = format(month, 'yyyy-MM') === format(new Date(), 'yyyy-MM');
  const defaultDate = isCurrentMonth ? ymd(new Date()) : ymd(endOfMonth(month));
  const clientLogs = data.logs.filter((l) => l.client_id === current.client.id);

  const add = async (typeId, stage, extra = {}) => {
    setBusy(`${typeId}-${stage}`);
    const { data: row, error } = await supabase
      .from('social_logs')
      .insert({ client_id: current.client.id, type_id: typeId, stage, quantity: 1, log_date: defaultDate, ...extra })
      .select('*, profiles:created_by(full_name)')
      .single();
    setBusy(null);
    if (error) return toast(cleanDbMessage(error), 'error');
    setData((d) => ({ ...d, logs: [row, ...d.logs] }));
  };

  const subtract = async (typeId, stage) => {
    const latest = clientLogs.find((l) => l.type_id === typeId && l.stage === stage);
    if (!latest) return;
    if (latest.task_id) {
      const ok = await confirm({
        title: 'Remove this posted task?',
        message: `"${latest.task_title || 'Task'}"${latest.made_by_name ? ` by ${latest.made_by_name}` : ''} will be removed from posted and go back to the task list.`,
        confirmLabel: 'Remove',
        danger: true,
      });
      if (!ok) return;
      setBusy(`${typeId}-${stage}`);
      const { error } = await supabase.from('social_logs').delete().eq('id', latest.id);
      setBusy(null);
      if (error) return toast(cleanDbMessage(error), 'error');
      setData((d) => ({ ...d, logs: d.logs.filter((l) => l.id !== latest.id) }));
      return;
    }
    setBusy(`${typeId}-${stage}`);
    const res =
      latest.quantity > 1
        ? await supabase.from('social_logs').update({ quantity: latest.quantity - 1 }).eq('id', latest.id).select('*, profiles:created_by(full_name)').single()
        : await supabase.from('social_logs').delete().eq('id', latest.id);
    setBusy(null);
    if (res.error) return toast(cleanDbMessage(res.error), 'error');
    setData((d) => ({
      ...d,
      logs: latest.quantity > 1 ? d.logs.map((l) => (l.id === latest.id ? res.data : l)) : d.logs.filter((l) => l.id !== latest.id),
    }));
  };

  const removeLog = async (log) => {
    const ok = await confirm({ title: 'Remove this entry?', message: `${log.stage === 'posted' ? 'Posted' : 'Created'} ${log.quantity} × ${typeName(data.types, log.type_id)} on ${format(parseISO(log.log_date), 'dd MMM')}.`, confirmLabel: 'Remove', danger: true });
    if (!ok) return;
    const { error } = await supabase.from('social_logs').delete().eq('id', log.id);
    if (error) return toast(cleanDbMessage(error), 'error');
    setData((d) => ({ ...d, logs: d.logs.filter((l) => l.id !== log.id) }));
  };

  return (
    <div className="soc-layout">
      {/* Client picker */}
      <Card pad={false} className="soc-picker">
        <div style={{ padding: 12, borderBottom: '1px solid var(--border)' }}>
          <label className="search-box">
            <Search size={16} />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find client" aria-label="Find client" />
          </label>
        </div>
        <div className="soc-client-list">
          {list.map((c) => (
            <button
              type="button"
              key={c.client.id}
              className={`soc-client ${c.client.id === current.client.id ? 'active' : ''}`}
              onClick={() => {
                setClientId(c.client.id);
                setEditPkg(false);
              }}
            >
              <Avatar name={c.client.name} size="sm" />
              <span className="soc-client-name truncate">{c.client.name}</span>
              <span className="xs muted tabular">
                {c.posted}
                {c.hasPackage ? `/${c.quota}` : ''}
              </span>
            </button>
          ))}
        </div>
      </Card>

      {/* Mobile picker */}
      <select className="select soc-picker-mobile" value={current.client.id} onChange={(e) => { setClientId(e.target.value); setEditPkg(false); }} aria-label="Client">
        {report.clients.map((c) => (
          <option key={c.client.id} value={c.client.id}>
            {c.client.name} · {c.posted}{c.hasPackage ? `/${c.quota}` : ''} posted
          </option>
        ))}
      </select>

      <div className="stack">
        <Card
          title={current.client.name}
          subtitle={`${format(month, 'MMMM yyyy')} · ${current.hasPackage ? `${current.posted} of ${current.quota} posted` : 'No package set yet'}`}
          pad={false}
          actions={
            <>
              <Button size="sm" icon={Package} onClick={() => setEditPkg((v) => !v)}>{editPkg ? 'Done' : 'Edit package'}</Button>
              <Button size="sm" icon={Plus} onClick={() => setDetail({ type_id: data.types.find((t) => t.is_active)?.id, stage: 'posted', quantity: 1, log_date: defaultDate, platform: '', link: '', note: '' })}>
                Add with details
              </Button>
            </>
          }
        >
          {!editPkg && current.otherServices && (
            <div className="soc-services">
              <span className="xs strong muted">Also in package</span>
              <p>{current.otherServices}</p>
            </div>
          )}
          {editPkg ? (
            <PackageEditor client={current} types={report.types} setData={setData} toast={toast} onDone={() => setEditPkg(false)} />
          ) : (
            <div className="soc-rows">
              <div className="soc-row soc-row-head">
                <span>Content</span>
                <span>Posted</span>
                <span>Created (from tasks)</span>
              </div>
              {current.rows.map((r) => (
                <div className="soc-row" key={r.type.id}>
                  <div className="soc-row-info">
                    <div className="strong">{r.type.name}</div>
                    <div className="xs muted">
                      {r.quota
                        ? `${r.quota} in package`
                        : r.type.kind === 'other' && current.otherServices
                          ? 'See package notes above'
                          : current.hasPackage
                            ? 'Not in package'
                            : 'No package'}
                      {r.stock > 0 && ` · ${r.stock} in stock`}
                    </div>
                    <div style={{ marginTop: 4 }}>
                      {r.extra > 0 ? (
                        <Badge tone="amber">+{r.extra} extra</Badge>
                      ) : r.quota > 0 ? (
                        r.remaining > 0 ? <Badge tone="blue">{r.remaining} left</Badge> : <Badge tone="green">Done</Badge>
                      ) : null}
                    </div>
                  </div>
                  <Stepper
                    label="Posted"
                    value={r.posted}
                    busy={busy === `${r.type.id}-posted`}
                    onMinus={() => subtract(r.type.id, 'posted')}
                    onPlus={() => setPickFor(r.type)}
                  />
                  <div className="created-box" title="Filled in automatically from the team's tasks">
                    <span className="stepper-label">Created</span>
                    <div className="created-val">
                      <span className="tabular">{r.created}</span>
                      {r.awaiting > 0 && <span className="created-wait">+{r.awaiting} awaiting approval</span>}
                    </div>
                  </div>
                  {r.type.kind === 'other' && (
                    <OtherEntries logs={clientLogs.filter((l) => l.type_id === r.type.id)} />
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card title="Activity this month" subtitle={`${clientLogs.length} entr${clientLogs.length === 1 ? 'y' : 'ies'}`} pad={false}>
          {clientLogs.length === 0 ? (
            <EmptyState icon={Send} title="Nothing logged yet" text="Use the + buttons above each time something is created or posted." />
          ) : (
            <div className="list">
              {clientLogs.slice(0, 60).map((l) => (
                <div className="list-row" key={l.id}>
                  <span className={`soc-dot ${l.stage}`} />
                  <div className="list-main">
                    <div className="list-title">
                      {l.stage === 'posted' ? 'Posted' : 'Created'} {l.quantity > 1 ? `${l.quantity} × ` : ''}
                      {l.task_title ? l.task_title : isOther(data.types, l.type_id) && l.note ? l.note : typeName(data.types, l.type_id)}
                      {l.task_id && <Badge tone="green"><ClipboardList size={11} /> Task</Badge>}
                    </div>
                    <div className="list-sub">
                      {format(parseISO(l.log_date), 'EEE, dd MMM')}
                      {l.task_title ? ` · ${typeName(data.types, l.type_id)}` : ''}
                      {l.made_by_name ? ` · made by ${l.made_by_name}` : ''}
                      {isOther(data.types, l.type_id) && l.note ? ` · ${typeName(data.types, l.type_id)}` : ''}
                      {l.platform ? ` · ${l.platform}` : ''}
                      {l.profiles?.full_name ? ` · ${l.profiles.full_name}` : ''}
                      {!isOther(data.types, l.type_id) && l.note ? ` · ${l.note}` : ''}
                    </div>
                  </div>
                  <div className="list-end">
                    {l.link && (
                      <a className="icon-btn" href={l.link} target="_blank" rel="noreferrer" aria-label="Open link">
                        <ExternalLink size={15} />
                      </a>
                    )}
                    <button className="icon-btn" onClick={() => removeLog(l)} aria-label="Remove entry">
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <TaskPicker
        target={pickFor}
        client={current.client}
        types={data.types.filter((t) => t.is_active)}
        pageMonth={month}
        defaultDate={defaultDate}
        onClose={() => setPickFor(null)}
        onPosted={(rows) => {
          setData((d) => ({ ...d, logs: [...rows, ...d.logs] }));
          setPickFor(null);
          toast(rows.length > 1 ? `${rows.length} tasks posted` : 'Task posted');
        }}
        onPostWithoutTask={async (typeId) => {
          const t = data.types.find((x) => x.id === typeId);
          setPickFor(null);
          if (t?.kind === 'other') setOtherFor({ type: t, stage: 'posted' });
          else await add(typeId, 'posted');
        }}
      />

      <OtherModal
        target={otherFor}
        clientName={current.client.name}
        month={month}
        defaultDate={defaultDate}
        onClose={() => setOtherFor(null)}
        onSave={async (entry) => {
          await add(otherFor.type.id, otherFor.stage, entry);
          setOtherFor(null);
          toast('Saved');
        }}
      />

      <DetailModal
        entry={detail}
        types={data.types.filter((t) => t.is_active)}
        month={month}
        onClose={() => setDetail(null)}
        onSave={async (entry) => {
          const { type_id, stage, ...rest } = entry;
          await add(type_id, stage, rest);
          setDetail(null);
          toast('Entry added');
        }}
      />
    </div>
  );
}

const typeName = (types, id) => types.find((t) => t.id === id)?.name || 'Creative';
const isOther = (types, id) => types.find((t) => t.id === id)?.kind === 'other';

function Stepper({ label, value, onMinus, onPlus, busy, muted }) {
  return (
    <div className={`stepper ${muted ? 'muted' : ''}`}>
      <span className="stepper-label">{label}</span>
      <div className="stepper-ctl">
        <button type="button" onClick={onMinus} disabled={busy || value === 0} aria-label={`One less ${label.toLowerCase()}`}>
          <Minus size={16} />
        </button>
        <span className="stepper-val tabular">{busy ? <span className="spinner sm" /> : value}</span>
        <button type="button" className="plus" onClick={onPlus} disabled={busy} aria-label={`One more ${label.toLowerCase()}`}>
          <Plus size={16} />
        </button>
      </div>
    </div>
  );
}

function PackageEditor({ client, types, setData, toast, onDone }) {
  const [values, setValues] = useState(() => Object.fromEntries(client.rows.map((r) => [r.type.id, r.quota || ''])));
  const [services, setServices] = useState(client.otherServices || '');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    const rows = types.map((t) => ({ client_id: client.client.id, type_id: t.id, monthly_quota: Math.max(0, parseInt(values[t.id], 10) || 0), updated_at: new Date().toISOString() }));
    const { data: saved, error } = await supabase.from('social_packages').upsert(rows, { onConflict: 'client_id,type_id' }).select('*');
    if (error) {
      setSaving(false);
      return toast(cleanDbMessage(error), 'error');
    }
    const { error: e2 } = await supabase
      .from('social_client_notes')
      .upsert({ client_id: client.client.id, other_services: services.trim() || null, updated_at: new Date().toISOString() }, { onConflict: 'client_id' });
    setSaving(false);
    if (e2) toast('Counts saved, but other services could not be saved. Run migrations/008_social_package_notes.sql.', 'error');
    setData((d) => ({
      ...d,
      packages: [...d.packages.filter((p) => p.client_id !== client.client.id), ...(saved || [])],
      notes: e2 ? d.notes : { ...(d.notes || {}), [client.client.id]: { client_id: client.client.id, other_services: services.trim() || null } },
    }));
    toast('Package saved');
    onDone();
  };

  return (
    <div className="card-pad stack-sm">
      <p className="small muted" style={{ margin: 0 }}>How many of each are included every month. Leave 0 if not included.</p>
      {types.map((t) => (
        <div className="row-between" key={t.id}>
          <span className="small strong">{t.name}</span>
          <input
            className="input"
            style={{ width: 100, textAlign: 'right' }}
            type="number"
            min={0}
            inputMode="numeric"
            value={values[t.id]}
            placeholder="0"
            onChange={(e) => setValues((v) => ({ ...v, [t.id]: e.target.value }))}
          />
        </div>
      ))}
      <Field label="Other services or creatives in the package" hint="Anything not counted above, e.g. 1 brochure a month, website banner updates, festival greetings.">
        <textarea className="textarea" value={services} onChange={(e) => setServices(e.target.value)} placeholder="1 brochure a month, website banner updates" />
      </Field>
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 6 }}>
        <Button onClick={onDone}>Cancel</Button>
        <Button variant="primary" loading={saving} onClick={save}>Save package</Button>
      </div>
    </div>
  );
}

function DetailModal({ entry, types, month, onClose, onSave }) {
  const [f, setF] = useState(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => setF(entry), [entry]);
  if (!entry || !f) return null;
  const set = (p) => setF((x) => ({ ...x, ...p }));
  const minDate = ymd(startOfMonth(month));
  const maxDate = ymd(endOfMonth(month));

  return (
    <Modal
      open
      onClose={onClose}
      title="Add entry"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            loading={saving}
            onClick={async () => {
              setSaving(true);
              await onSave({
                type_id: f.type_id,
                stage: f.stage,
                quantity: Math.max(1, Math.min(100, Number(f.quantity) || 1)),
                log_date: f.log_date,
                platform: f.platform || null,
                link: f.link.trim() || null,
                note: f.note.trim() || null,
              });
              setSaving(false);
            }}
          >
            Add
          </Button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="Stage" className="span-2">
          <div className="segmented full">
            {[
              ['posted', 'Posted'],
              ['created', 'Created'],
            ].map(([v, l]) => (
              <button type="button" key={v} className={f.stage === v ? 'active' : ''} onClick={() => set({ stage: v })}>
                {l}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Content type">
          <select className="select" value={f.type_id} onChange={(e) => set({ type_id: e.target.value })}>
            {types.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
        </Field>
        <Field label="How many">
          <input className="input" type="number" min={1} max={100} value={f.quantity} onChange={(e) => set({ quantity: e.target.value })} />
        </Field>
        <Field label="Date">
          <input className="input" type="date" value={f.log_date} min={minDate} max={maxDate} onChange={(e) => set({ log_date: e.target.value })} />
        </Field>
        <Field label="Platform">
          <select className="select" value={f.platform} onChange={(e) => set({ platform: e.target.value })}>
            <option value="">—</option>
            {PLATFORMS.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </Field>
        <Field label="Post link" className="span-2">
          <input className="input" type="url" value={f.link} onChange={(e) => set({ link: e.target.value })} placeholder="https://instagram.com/p/…" />
        </Field>
        <Field label={types.find((t) => t.id === f.type_id)?.kind === 'other' ? 'What was created' : 'Note'} className="span-2">
          <input
            className="input"
            value={f.note}
            onChange={(e) => set({ note: e.target.value })}
            placeholder={types.find((t) => t.id === f.type_id)?.kind === 'other' ? 'e.g. Diwali brochure, menu card' : 'Optional'}
          />
        </Field>
      </div>
    </Modal>
  );
}

/* ---------------- Settings (admin) ---------------- */

function SocialSettings({ types, toast, reload }) {
  const [people, setPeople] = useState([]);
  const [managers, setManagers] = useState(new Set());
  const [newType, setNewType] = useState({ name: '', kind: 'design' });
  const [loading, setLoading] = useState(true);

  const load = async () => {
    const [p, m] = await Promise.all([
      supabase.from('profiles').select('id, full_name, designation, role, status').order('full_name'),
      supabase.from('social_managers').select('employee_id'),
    ]);
    setPeople((p.data || []).filter((x) => x.status !== 'inactive' && (x.role === 'employee' || x.role === 'social_manager')));
    setManagers(new Set((m.data || []).map((x) => x.employee_id)));
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, []);

  const toggleManager = async (id, on) => {
    const { error } = on
      ? await supabase.from('social_managers').insert({ employee_id: id })
      : await supabase.from('social_managers').delete().eq('employee_id', id);
    if (error) return toast(cleanDbMessage(error), 'error');
    setManagers((s) => {
      const n = new Set(s);
      on ? n.add(id) : n.delete(id);
      return n;
    });
    toast(on ? 'Access given' : 'Access removed');
  };

  const toggleType = async (t) => {
    const { error } = await supabase.from('social_content_types').update({ is_active: !t.is_active }).eq('id', t.id);
    if (error) return toast(cleanDbMessage(error), 'error');
    reload();
  };

  const addType = async () => {
    if (!newType.name.trim()) return;
    const { error } = await supabase.from('social_content_types').insert({ name: newType.name.trim(), kind: newType.kind, sort_order: types.length + 1 });
    if (error) return toast(cleanDbMessage(error), 'error');
    setNewType({ name: '', kind: 'design' });
    toast('Content type added');
    reload();
  };

  return (
    <div className="grid-2">
      <Card title="Social media managers" subtitle="Admins, project managers and anyone with the Social media manager role always have access. Tick others to give them access too." pad={false}>
        {loading ? (
          <Loading />
        ) : people.length === 0 ? (
          <EmptyState title="No employees" />
        ) : (
          <div className="list">
            {people.map((p) => (
              <label className="list-row" key={p.id} style={{ cursor: 'pointer' }}>
                <Avatar name={p.full_name} size="sm" />
                <div className="list-main">
                  <div className="list-title">{p.full_name}</div>
                  <div className="list-sub">{p.designation || 'Employee'}</div>
                </div>
                {p.role === 'social_manager' ? (
                  <Badge tone="green">By role</Badge>
                ) : (
                  <input type="checkbox" checked={managers.has(p.id)} onChange={(e) => toggleManager(p.id, e.target.checked)} style={{ width: 20, height: 20, accentColor: 'var(--brand)' }} />
                )}
              </label>
            ))}
          </div>
        )}
      </Card>

      <Card title="Content types" subtitle="What you track for each client" pad={false}>
        <div className="list">
          {types.map((t) => (
            <div className="list-row" key={t.id}>
              <div className="list-main">
                <div className="list-title">{t.name}</div>
                <div className="list-sub" style={{ textTransform: 'capitalize' }}>{t.kind}</div>
              </div>
              <Button size="sm" variant={t.is_active ? 'default' : 'ghost'} onClick={() => toggleType(t)}>{t.is_active ? 'Active' : 'Hidden'}</Button>
            </div>
          ))}
          <div className="list-row">
            <input className="input" placeholder="New type, e.g. Motion poster" value={newType.name} onChange={(e) => setNewType({ ...newType, name: e.target.value })} style={{ flex: 1 }} />
            <select className="select" style={{ width: 110 }} value={newType.kind} onChange={(e) => setNewType({ ...newType, kind: e.target.value })}>
              <option value="design">Design</option>
              <option value="video">Video</option>
              <option value="other">Other</option>
            </select>
            <Button size="sm" variant="primary" icon={Plus} onClick={addType}>Add</Button>
          </div>
        </div>
      </Card>
    </div>
  );
}

function OtherEntries({ logs }) {
  if (!logs.length) return null;
  return (
    <div className="soc-other-list">
      {logs.slice(0, 8).map((l) => (
        <span key={l.id} className={`soc-other ${l.stage}`}>
          <strong>{l.stage === 'posted' ? 'Posted' : 'Created'}</strong>
          {l.quantity > 1 ? ` ${l.quantity}×` : ''} {l.note || 'No description'}
          <em>{format(parseISO(l.log_date), 'dd MMM')}</em>
        </span>
      ))}
      {logs.length > 8 && <span className="xs muted">+{logs.length - 8} more in activity below</span>}
    </div>
  );
}

function OtherModal({ target, clientName, month, defaultDate, onClose, onSave }) {
  const [f, setF] = useState({ note: '', quantity: 1, log_date: defaultDate, link: '' });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState(null);

  useEffect(() => {
    if (target) {
      setF({ note: '', quantity: 1, log_date: defaultDate, link: '' });
      setErr(null);
    }
  }, [target]);

  if (!target) return null;
  const set = (p) => setF((x) => ({ ...x, ...p }));
  const verb = target.stage === 'posted' ? 'posted' : 'created';

  const save = async () => {
    if (!f.note.trim()) return setErr('Write what was ' + verb + '.');
    setSaving(true);
    await onSave({
      note: f.note.trim(),
      quantity: Math.max(1, Math.min(100, Number(f.quantity) || 1)),
      log_date: f.log_date,
      link: f.link.trim() || null,
    });
    setSaving(false);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`What was ${verb} for ${clientName}?`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={saving} onClick={save}>Save</Button>
        </>
      }
    >
      <div className="form-grid">
        <Field label={`${target.type.name} — description`} className="span-2">
          <input className="input" autoFocus value={f.note} onChange={(e) => { set({ note: e.target.value }); setErr(null); }} placeholder="e.g. Diwali brochure, menu card, LinkedIn banner" />
        </Field>
        <Field label="How many">
          <input className="input" type="number" min={1} max={100} value={f.quantity} onChange={(e) => set({ quantity: e.target.value })} />
        </Field>
        <Field label="Date">
          <input className="input" type="date" value={f.log_date} min={ymd(startOfMonth(month))} max={ymd(endOfMonth(month))} onChange={(e) => set({ log_date: e.target.value })} />
        </Field>
        <Field label="Link (optional)" className="span-2">
          <input className="input" type="url" value={f.link} onChange={(e) => set({ link: e.target.value })} placeholder="Drive / post link" />
        </Field>
      </div>
      {err && <div style={{ marginTop: 10 }}><Alert>{err}</Alert></div>}
    </Modal>
  );
}

/* ---------------- Admin: creative prices per client ---------------- */

function CreativePrices({ types, toast }) {
  const [clients, setClients] = useState([]);
  const [rates, setRates] = useState({}); // `${client}|${type}` → value (string)
  const [orig, setOrig] = useState({});
  const [q, setQ] = useState('');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    (async () => {
      const [c, r] = await Promise.all([
        supabase.from('fin_clients').select('id, name, client_type, is_active').order('name'),
        supabase.from('social_client_rates').select('*'),
      ]);
      if (r.error) setError(friendlyError(r.error));
      const map = Object.fromEntries((r.data || []).map((x) => [`${x.client_id}|${x.type_id}`, String(Number(x.rate))]));
      setClients((c.data || []).filter((x) => x.is_active));
      setRates(map);
      setOrig(map);
      setLoading(false);
    })();
  }, []);

  const key = (c, t) => `${c}|${t}`;
  const changed = Object.keys({ ...rates, ...orig }).filter((k) => (rates[k] || '') !== (orig[k] || ''));

  const save = async () => {
    setSaving(true);
    const rows = changed.map((k) => {
      const [client_id, type_id] = k.split('|');
      return { client_id, type_id, rate: Math.max(0, Number(rates[k]) || 0), updated_at: new Date().toISOString() };
    });
    const { error: err } = await supabase.from('social_client_rates').upsert(rows, { onConflict: 'client_id,type_id' });
    setSaving(false);
    if (err) return toast(cleanDbMessage(err), 'error');
    setOrig({ ...rates });
    toast('Prices saved. New posts use these prices — use "Re-price month" on Team Revenue to update earlier posts.');
  };

  const list = clients.filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase()));

  return (
    <Card
      title="Creative prices per client"
      subtitle="What each client pays for one creative. Posted tasks are billed to the employee who made them at these prices. Only admins see this."
      pad={false}
      actions={
        <Button size="sm" variant="primary" loading={saving} disabled={!changed.length} onClick={save}>
          {changed.length ? `Save ${changed.length} change${changed.length > 1 ? 's' : ''}` : 'Saved'}
        </Button>
      }
    >
      {error && <div style={{ padding: 12 }}><Alert>{error}</Alert></div>}
      <div style={{ padding: '12px 20px', borderBottom: '1px solid var(--border)' }}>
        <label className="search-box" style={{ maxWidth: 280 }}>
          <Search size={16} />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find client" aria-label="Find client" />
        </label>
      </div>
      {loading ? (
        <Loading />
      ) : list.length === 0 ? (
        <EmptyState title="No clients" text="Add clients in Finance → Clients." />
      ) : (
        <div className="table-wrap">
          <table className="table responsive">
            <thead>
              <tr>
                <th>Client</th>
                {types.map((t) => (
                  <th key={t.id} className="num">{t.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.id}>
                  <td data-label="">
                    <div style={{ textAlign: 'left' }}>
                      <div className="strong">{c.name}</div>
                      <div className="xs muted">{c.client_type === 'one_time' ? 'One-time' : 'Retainer'}</div>
                    </div>
                  </td>
                  {types.map((t) => (
                    <td key={t.id} data-label={t.name} className="num">
                      <span className="price-input">
                        <span>₹</span>
                        <input
                          type="number"
                          min={0}
                          inputMode="decimal"
                          placeholder="0"
                          value={rates[key(c.id, t.id)] ?? ''}
                          onChange={(e) => setRates((r) => ({ ...r, [key(c.id, t.id)]: e.target.value }))}
                          aria-label={`${c.name} ${t.name} price`}
                        />
                      </span>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/* ---------------- Admin: which task categories can be posted ---------------- */

function PostableCategories({ toast }) {
  const [cats, setCats] = useState([]);

  useEffect(() => {
    supabase.from('task_categories').select('id, name, creative_kind, is_active').order('sort_order').then(({ data }) => setCats(data || []));
  }, []);

  const setKind = async (cat, kind) => {
    const { error } = await supabase.from('task_categories').update({ creative_kind: kind || null }).eq('id', cat.id);
    if (error) return toast(cleanDbMessage(error), 'error');
    setCats((list) => list.map((c) => (c.id === cat.id ? { ...c, creative_kind: kind || null } : c)));
    toast('Saved');
  };

  return (
    <Card title="Which tasks can be posted" subtitle="Task categories that appear in the social media manager's task list, as design or video." pad={false}>
      <div className="list">
        {cats.map((c) => (
          <div className="list-row" key={c.id}>
            <div className="list-main">
              <div className="list-title">{c.name}</div>
              {!c.is_active && <div className="list-sub">Inactive category</div>}
            </div>
            <select className="select" style={{ width: 170 }} value={c.creative_kind || ''} onChange={(e) => setKind(c, e.target.value)} aria-label={`${c.name} posting type`}>
              <option value="">Not posted</option>
              <option value="design">Design</option>
              <option value="video">Video</option>
            </select>
          </div>
        ))}
      </div>
    </Card>
  );
}
