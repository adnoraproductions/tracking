import React, { useEffect, useMemo, useState } from 'react';
import { addMonths, format, parseISO, startOfMonth } from 'date-fns';
import { Search, Check, ChevronLeft, ChevronRight, ClipboardList, ExternalLink, Image as ImageIcon, Film } from 'lucide-react';
import { supabase } from '../../lib/supabase/client';
import { cleanDbMessage, friendlyError } from '../../lib/hr';
import { ymd } from '../../lib/format';
import { Button, Modal, EmptyState, Alert, Loading } from '../../components/ui';

/**
 * Pick approved, not-yet-posted tasks to mark as posted for a client.
 * Only lists tasks of the chosen kind (design / video) from the chosen month.
 * The database credits each post to the employee who made the task and bills it
 * at the client's price — nothing about prices or amounts is shown here.
 */
export default function TaskPicker({ target, client, types, pageMonth, defaultDate, onClose, onPosted, onPostWithoutTask }) {
  const [kind, setKind] = useState('design');
  const [typeFilter, setTypeFilter] = useState('all');
  const [month, setMonth] = useState(startOfMonth(pageMonth));
  const [scope, setScope] = useState('client');
  const [q, setQ] = useState('');
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(new Set());
  const [posting, setPosting] = useState(false);

  // reset when opened for a row
  useEffect(() => {
    if (!target) return;
    const k = target.kind === 'video' ? 'video' : 'design';
    setKind(k);
    setTypeFilter(target.id);
    setMonth(startOfMonth(pageMonth));
    setScope('client');
    setQ('');
    setSelected(new Set());
    setError(null);
  }, [target]);

  const typeLabel = (t) => (t.custom_label ? t.custom_label : t.type_name || 'Creative');

  const load = async () => {
    setLoading(true);
    setError(null);
    const { data, error: err } = await supabase.rpc('social_postable_tasks', { p_month: ymd(month), p_kind: kind });
    setLoading(false);
    if (err) {
      setError(friendlyError(err));
      setTasks([]);
      return;
    }
    setTasks(data || []);
    setSelected(new Set());
  };

  useEffect(() => {
    if (target) load();
  }, [target, kind, month]);

  const isForClient = (t) =>
    t.client_id ? t.client_id === client.id : (t.client_name || '').trim().toLowerCase() === client.name.trim().toLowerCase();

  const forClient = tasks.filter(isForClient);
  const scoped = scope === 'client' ? forClient : tasks;
  // creative types present in this list, for the filter chips
  const typeOptions = useMemo(() => {
    const m = new Map();
    for (const t of scoped) if (t.type_id) m.set(t.type_id, (m.get(t.type_id) || 0) + 1);
    return [...m.entries()].map(([id, n]) => ({ id, n, name: types.find((x) => x.id === id)?.name || scoped.find((x) => x.type_id === id)?.type_name || 'Creative' }));
  }, [tasks, scope, client]);
  const effectiveType = typeFilter !== 'all' && typeOptions.some((o) => o.id === typeFilter) ? typeFilter : 'all';
  const list = useMemo(() => {
    let base = effectiveType === 'all' ? scoped : scoped.filter((t) => t.type_id === effectiveType);
    const s = q.trim().toLowerCase();
    if (s) base = base.filter((t) => [t.title, t.custom_label, t.type_name, t.employee_name, t.client_name, t.category].join(' ').toLowerCase().includes(s));
    return base;
  }, [tasks, scope, q, client, effectiveType]);

  if (!target) return null;

  const toggle = (id) =>
    setSelected((cur) => {
      const n = new Set(cur);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  const post = async () => {
    if (!selected.size) return;
    setPosting(true);
    setError(null);
    const byId = Object.fromEntries(tasks.map((t) => [t.id, t]));
    const rows = [...selected].map((taskId) => ({
      client_id: client.id,
      type_id: byId[taskId]?.type_id || target.id, // the database uses the task's own creative type
      stage: 'posted',
      quantity: 1, // replaced by the task's own quantity in the database
      log_date: defaultDate,
      task_id: taskId,
    }));
    const { data, error: err } = await supabase.from('social_logs').insert(rows).select('*, profiles:created_by(full_name)');
    setPosting(false);
    if (err) {
      if (/duplicate key|unique/i.test(err.message)) {
        setError('One of these tasks was just posted by someone else. The list has been refreshed — please select again.');
        load();
      } else {
        setError(cleanDbMessage(err));
      }
      return;
    }
    onPosted(data || []);
  };

  const otherClientsCount = tasks.length - forClient.length;
  const selectedTasks = tasks.filter((t) => selected.has(t.id));
  const units = selectedTasks.reduce((s, t) => s + (t.quantity || 1), 0);

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={`Post for ${client.name}`}
      footer={
        <>
          <button type="button" className="link-btn small muted" style={{ marginRight: 'auto' }} onClick={() => onPostWithoutTask(target.id)}>
            Post without a task
          </button>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={Check} loading={posting} disabled={!selected.size} onClick={post}>
            {selected.size ? `Post ${selected.size} task${selected.size > 1 ? 's' : ''}${units !== selected.size ? ` (${units})` : ''}` : 'Post'}
          </Button>
        </>
      }
    >
      <div className="stack-sm">
        {/* Step 1: design or video + content type */}
        <div className="picker-top">
          <div className="segmented full" role="tablist" aria-label="Kind">
            <button type="button" className={kind === 'design' ? 'active' : ''} onClick={() => setKind('design')}>
              <ImageIcon size={14} /> Design
            </button>
            <button type="button" className={kind === 'video' ? 'active' : ''} onClick={() => setKind('video')}>
              <Film size={14} /> Video
            </button>
          </div>

        </div>

        {/* Step 2: month, client scope, search */}
        <div className="picker-filters">
          <div className="month-picker">
            <button type="button" aria-label="Previous month" onClick={() => setMonth(startOfMonth(addMonths(month, -1)))}>
              <ChevronLeft size={16} />
            </button>
            <span>{format(month, 'MMM yyyy')}</span>
            <button type="button" aria-label="Next month" disabled={format(month, 'yyyy-MM') >= format(new Date(), 'yyyy-MM')} onClick={() => setMonth(startOfMonth(addMonths(month, 1)))}>
              <ChevronRight size={16} />
            </button>
          </div>
          <div className="segmented" role="tablist" aria-label="Whose tasks">
            <button type="button" className={scope === 'client' ? 'active' : ''} onClick={() => setScope('client')}>
              {client.name.split(' ')[0]} <span className="muted xs">{forClient.length}</span>
            </button>
            <button type="button" className={scope === 'all' ? 'active' : ''} onClick={() => setScope('all')}>
              All clients <span className="muted xs">{tasks.length}</span>
            </button>
          </div>
          <label className="search-box" style={{ flex: '1 1 180px' }}>
            <Search size={16} />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search task or person" aria-label="Search tasks" />
          </label>
        </div>

        {typeOptions.length > 1 && (
          <div className="choice-chips">
            <button type="button" className={`choice-chip ${effectiveType === 'all' ? 'on' : ''}`} onClick={() => setTypeFilter('all')}>
              All {scoped.length}
            </button>
            {typeOptions.map((o) => (
              <button type="button" key={o.id} className={`choice-chip ${effectiveType === o.id ? 'on' : ''}`} onClick={() => setTypeFilter(o.id)}>
                {o.name} {o.n}
              </button>
            ))}
          </div>
        )}

        <p className="xs muted" style={{ margin: 0 }}>
          Showing approved {kind === 'design' ? 'design' : 'video'} tasks from {format(month, 'MMMM')} that haven't been posted yet.
        </p>

        {error && <Alert>{error}</Alert>}

        {/* Step 3: tick tasks */}
        <div className="picker-list">
          {loading ? (
            <Loading />
          ) : list.length === 0 ? (
            <EmptyState
              icon={ClipboardList}
              title={scope === 'client' ? `No unposted ${kind} tasks for ${client.name}` : `No unposted ${kind} tasks`}
              text={
                scope === 'client' && otherClientsCount > 0
                  ? `${otherClientsCount} task${otherClientsCount > 1 ? 's' : ''} from other clients — check "All clients".`
                  : 'Tasks appear here once they are approved.'
              }
            />
          ) : (
            list.map((t) => {
              const on = selected.has(t.id);
              return (
                <button type="button" key={t.id} className={`picker-row ${on ? 'on' : ''}`} onClick={() => toggle(t.id)} aria-pressed={on}>
                  <span className="picker-check">{on && <Check size={14} />}</span>
                  <span className="picker-main">
                    <span className="picker-title">
                      {t.title}
                      {t.quantity > 1 && <span className="picker-qty">×{t.quantity}</span>}
                      <span className="picker-type">{typeLabel(t)}</span>
                    </span>
                    <span className="picker-sub">
                      {t.employee_name || 'Unknown'} · {format(parseISO(t.task_date), 'dd MMM')} · {t.category}
                      {scope === 'all' && t.client_name ? ` · ${t.client_name}` : ''}
                      {scope === 'all' && !t.client_name ? ' · no client' : ''}
                    </span>
                  </span>
                  {t.link && (
                    <a href={t.link} target="_blank" rel="noreferrer" className="icon-btn" onClick={(e) => e.stopPropagation()} aria-label="Open file">
                      <ExternalLink size={14} />
                    </a>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </Modal>
  );
}
