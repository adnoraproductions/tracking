import { supabase } from './supabase/client';
import { monthRange } from './format';

let accessCache = null;

/** Can the signed-in user use the social media tracker? (admin, project manager or social manager) */
export async function canUseSocial(force = false) {
  if (accessCache !== null && !force) return accessCache;
  const { data, error } = await supabase.rpc('is_social');
  accessCache = !error && data === true;
  return accessCache;
}

export function resetSocialAccess() {
  accessCache = null;
}

export async function fetchSocialMonth(month) {
  const { startStr, endStr } = monthRange(month);
  const [c, t, p, l, n, tc] = await Promise.all([
    supabase.rpc('social_clients'),
    supabase.from('social_content_types').select('*').order('sort_order').order('name'),
    supabase.from('social_packages').select('*'),
    supabase
      .from('social_logs')
      .select('*, profiles:created_by(full_name)')
      .gte('log_date', startStr)
      .lte('log_date', endStr)
      .order('log_date', { ascending: false })
      .order('created_at', { ascending: false }),
    supabase.from('social_client_notes').select('*'),
    supabase.rpc('social_task_created', { p_month: startStr }),
  ]);
  for (const r of [c, t, p, l]) if (r.error) throw r.error;
  // package notes are optional (migration 008) — ignore if the table isn't there yet
  const notes = n.error ? {} : Object.fromEntries((n.data || []).map((x) => [x.client_id, x]));
  // creatives made by the team this month, from their tasks (migration 010)
  const taskCreated = tc.error ? [] : tc.data || [];
  return { clients: c.data || [], types: t.data || [], packages: p.data || [], logs: l.data || [], notes, taskCreated };
}

/**
 * Per-client report for a month.
 * For each content type: quota (package), created, posted,
 *   remaining = quota − posted, extra = posted − quota (only when the client has a package),
 *   stock = created − posted (made but not posted yet).
 */
export function buildReport({ clients, types, packages, logs, notes, taskCreated = [] }) {
  const activeTypes = types.filter((t) => t.is_active || logs.some((l) => l.type_id === t.id) || taskCreated.some((x) => x.type_id === t.id));
  const byClient = clients
    .filter((c) => c.is_active || logs.some((l) => l.client_id === c.id))
    .map((c) => {
      const pk = packages.filter((p) => p.client_id === c.id);
      const otherServices = (notes?.[c.id]?.other_services || '').trim();
      const hasPackage = pk.some((p) => p.monthly_quota > 0) || !!otherServices;
      const rows = activeTypes.map((t) => {
        const quota = pk.find((p) => p.type_id === t.id)?.monthly_quota || 0;
        const mine = logs.filter((l) => l.client_id === c.id && l.type_id === t.id);
        const posted = mine.filter((l) => l.stage === 'posted').reduce((s, l) => s + l.quantity, 0);
        const fromTasks = taskCreated.find((x) => x.client_id === c.id && x.type_id === t.id);
        const manualCreated = mine.filter((l) => l.stage === 'created').reduce((s, l) => s + l.quantity, 0);
        const created = manualCreated + Number(fromTasks?.approved_qty || 0);
        const awaiting = Number(fromTasks?.pending_qty || 0);
        return {
          type: t,
          quota,
          posted,
          created,
          awaiting,
          remaining: Math.max(0, quota - posted),
          // "Other" creatives described only in words can't be counted against the package
          extra: hasPackage && !(t.kind === 'other' && otherServices && quota === 0) ? Math.max(0, posted - quota) : 0,
          stock: Math.max(0, created - posted),
        };
      });
      const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
      return {
        client: c,
        otherServices,
        hasPackage,
        rows,
        quota: sum('quota'),
        posted: sum('posted'),
        created: sum('created'),
        remaining: sum('remaining'),
        extra: sum('extra'),
        stock: sum('stock'),
        awaiting: sum('awaiting'),
      };
    });
  const total = (k) => byClient.reduce((s, r) => s + r[k], 0);
  return {
    clients: byClient,
    types: activeTypes,
    totals: { quota: total('quota'), posted: total('posted'), created: total('created'), remaining: total('remaining'), extra: total('extra'), stock: total('stock'), awaiting: total('awaiting') },
  };
}

export const PLATFORMS = ['Instagram', 'Facebook', 'YouTube', 'LinkedIn', 'X / Twitter', 'WhatsApp', 'Other'];
