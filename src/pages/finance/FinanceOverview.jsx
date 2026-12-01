import React, { useEffect, useMemo, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { ArrowDownLeft, Hourglass, Receipt, Users, Wallet, Repeat, Plus, FileText, History, TrendingUp, TrendingDown, Minus } from 'lucide-react';
import { supabase } from '../../lib/supabase/client';
import { money, monthRange, ymd } from '../../lib/format';
import { Card, Stat, Button, EmptyState, Avatar, Badge } from '../../components/ui';
import { generateRecurringInvoices, isRetainerBill, monthLedger } from './shared';

/**
 * One month's finances, start to finish:
 *   Revenue  = bills for this month
 *   Costs    = expenses dated this month + this month's salaries (released on the last day)
 *   Result   = Revenue − Costs  → Profit / Break-even / Loss
 * Unpaid bills from earlier months stay in their own month and are only listed as a reminder.
 */
export default function FinanceOverview({ ledger, month, setMonth, currency, reload, actions, toast, setTab }) {
  const { clients, invoices } = ledger;
  const { startStr, endStr } = monthRange(month);
  const [spend, setSpend] = useState({ expenses: 0, salaries: 0, salariesPaid: 0, expectedOnly: 0 });
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    (async () => {
      const [e, p, base] = await Promise.all([
        supabase.from('fin_expenses').select('amount').gte('expense_date', startStr).lte('expense_date', endStr),
        supabase.from('payroll_records').select('employee_id, net_pay, status').eq('month', startStr),
        supabase.from('employee_salaries').select('employee_id, monthly_salary, profiles(role, status)'),
      ]);
      const records = p.data || [];
      const have = new Set(records.map((x) => x.employee_id));
      // people without a calculated payroll yet: count their monthly salary (same rule as Expenses)
      const expected = (base.data || [])
        .filter((x) => !have.has(x.employee_id) && x.profiles && x.profiles.role !== 'admin' && x.profiles.status !== 'inactive')
        .reduce((s, x) => s + Number(x.monthly_salary || 0), 0);
      setSpend({
        expenses: (e.data || []).reduce((s, x) => s + Number(x.amount), 0),
        salaries: records.reduce((s, x) => s + Number(x.net_pay), 0) + expected,
        salariesPaid: records.filter((x) => x.status === 'paid').reduce((s, x) => s + Number(x.net_pay), 0),
        expectedOnly: expected,
      });
    })();
  }, [startStr]);

  const m = useMemo(() => monthLedger(ledger, month), [ledger, month]);
  const costs = spend.expenses + spend.salaries;
  const net = m.billed - costs;
  const margin = m.billed > 0 ? (net / m.billed) * 100 : null;
  const tolerance = Math.max(1000, m.billed * 0.02);
  const status =
    m.billed === 0 && costs === 0 ? 'none' : Math.abs(net) <= tolerance ? 'even' : net > 0 ? 'profit' : 'loss';
  const STATUS = {
    profit: { label: 'Profitable', tone: 'green', icon: TrendingUp, color: '#a3d64a' },
    even: { label: 'Break-even', tone: 'amber', icon: Minus, color: '#f5c451' },
    loss: { label: 'Loss', tone: 'red', icon: TrendingDown, color: '#fda29b' },
    none: { label: 'No activity yet', tone: 'gray', icon: Minus, color: '#fff' },
  }[status];
  const StatusIcon = STATUS.icon;
  const cashFlow = m.received - spend.expenses - spend.salariesPaid;

  // this month's bills, grouped by client
  const byClient = useMemo(() => {
    const out = {};
    for (const i of m.bills) {
      if (i.is_cancelled) continue;
      const r = (out[i.client_id] ||= { billed: 0, balance: 0, count: 0 });
      r.billed += Number(i.amount);
      r.balance += i.balance;
      r.count += 1;
    }
    return Object.entries(out)
      .map(([id, r]) => ({ client: clients.find((c) => c.id === id), ...r }))
      .filter((r) => r.client)
      .sort((a, b) => b.balance - a.balance || b.billed - a.billed);
  }, [m, clients]);

  const period = ymd(month);
  const recurring = clients.filter((c) => c.is_active && c.client_type === 'recurring' && Number(c.monthly_fee) > 0);
  const missing = recurring.filter((c) => !invoices.some((i) => i.client_id === c.id && isRetainerBill(i, period)));

  const generate = async () => {
    setGenerating(true);
    try {
      const n = await generateRecurringInvoices(month, clients, invoices);
      toast(n ? `${n} monthly bill${n > 1 ? 's' : ''} created` : 'All monthly bills already exist');
      reload();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setGenerating(false);
    }
  };

  const mName = format(month, 'MMMM');
  const releaseDay = format(parseISO(endStr), 'd MMM');

  return (
    <div className="stack">
      {/* Monthly result */}
      <div className="hero">
        <div className="row-between wrap" style={{ alignItems: 'flex-start', gap: 16 }}>
          <div>
            <div className="muted small">{format(month, 'MMMM yyyy')} · result</div>
            <div className="hero-value" style={{ color: STATUS.color }}>
              {net < 0 ? '−' : ''}
              {money(Math.abs(net), currency)}
            </div>
            <div className="row wrap" style={{ gap: 8, marginTop: 8 }}>
              <span className="hero-chip">
                <StatusIcon size={13} /> {STATUS.label}
                {margin !== null && status !== 'none' ? ` · ${Math.round(margin)}% margin` : ''}
              </span>
            </div>
          </div>
          <div className="pnl">
            <div className="pnl-row"><span>Revenue (bills for {mName})</span><strong>{money(m.billed, currency)}</strong></div>
            <div className="pnl-row"><span>Expenses</span><strong>−{money(spend.expenses, currency)}</strong></div>
            <div className="pnl-row"><span>Salaries (released {releaseDay})</span><strong>−{money(spend.salaries, currency)}</strong></div>
            <div className="pnl-row total"><span>Result</span><strong>{net < 0 ? '−' : ''}{money(Math.abs(net), currency)}</strong></div>
          </div>
        </div>
      </div>

      <div className="grid-stats">
        <Stat label={`Billed for ${mName}`} value={money(m.billed, currency)} sub={`${m.bills.filter((i) => !i.is_cancelled).length} bill${m.bills.length === 1 ? '' : 's'}`} icon={FileText} tone="green" />
        <Stat label={`Received in ${mName}`} value={money(m.received, currency)} sub={`${m.receivedPayments.length} payment${m.receivedPayments.length === 1 ? '' : 's'} · cash in`} icon={ArrowDownLeft} tone="blue" />
        <Stat label={`Still due for ${mName}`} value={money(m.due, currency)} sub={m.overdue ? `${money(m.overdue, currency)} overdue` : 'Nothing overdue'} icon={Hourglass} tone="amber" />
        <Stat
          label={`Costs in ${mName}`}
          value={money(costs, currency)}
          sub={`Expenses ${money(spend.expenses, currency)} · Salaries ${money(spend.salaries, currency)}${spend.expectedOnly ? ' (est.)' : ''}`}
          icon={Receipt}
          tone="violet"
        />
      </div>

      {missing.length > 0 && (
        <Card pad>
          <div className="row-between wrap">
            <div className="row">
              <span className="stat-icon" style={{ background: 'var(--blue-50)', color: 'var(--blue)' }}><Repeat size={16} /></span>
              <div>
                <div className="strong small">{missing.length} retainer bill{missing.length > 1 ? 's' : ''} not raised for {mName}</div>
                <div className="xs muted">{missing.map((c) => c.name).join(', ')}</div>
              </div>
            </div>
            <Button variant="dark" size="sm" loading={generating} onClick={generate}>Create {format(month, 'MMM')} bills</Button>
          </div>
        </Card>
      )}

      <div className="grid-2">
        <Card
          title={`${mName} bills by client`}
          subtitle={m.due ? `${money(m.due, currency)} still to collect` : 'Everything collected'}
          pad={false}
          actions={<Button size="sm" icon={Plus} onClick={() => actions.addPayment()}>Record payment</Button>}
        >
          {byClient.length === 0 ? (
            <EmptyState icon={Wallet} title={`No bills for ${mName}`} text="Bills you raise for this month appear here." />
          ) : (
            <div className="list">
              {byClient.map((r) => (
                <div className="list-row" key={r.client.id} style={{ cursor: r.balance > 0 ? 'pointer' : undefined }} onClick={() => r.balance > 0 && actions.addPayment({ client_id: r.client.id })}>
                  <Avatar name={r.client.name} size="sm" />
                  <div className="list-main">
                    <div className="list-title truncate">{r.client.name}</div>
                    <div className="list-sub">
                      {r.count} bill{r.count > 1 ? 's' : ''} · billed {money(r.billed, currency)}
                    </div>
                  </div>
                  <div className="list-end">
                    {r.balance > 0 ? <span className="strong tabular text-amber">{money(r.balance, currency)} due</span> : <Badge tone="green">Paid</Badge>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <div className="stack">
          <Card title="Cash this month" subtitle="Money actually in and out">
            <div className="stack-sm">
              <div className="row-between small"><span className="muted">Received from clients</span><span className="tabular strong text-green">+{money(m.received, currency)}</span></div>
              <div className="row-between small"><span className="muted">Expenses</span><span className="tabular">−{money(spend.expenses, currency)}</span></div>
              <div className="row-between small"><span className="muted">Salaries paid</span><span className="tabular">−{money(spend.salariesPaid, currency)}</span></div>
              <div className="row-between" style={{ borderTop: '1px solid var(--border)', paddingTop: 8 }}>
                <span className="strong small">Net cash</span>
                <span className={`tabular strong ${cashFlow < 0 ? 'text-red' : 'text-green'}`}>{cashFlow < 0 ? '−' : '+'}{money(Math.abs(cashFlow), currency)}</span>
              </div>
            </div>
          </Card>

          {m.earlierDue.length > 0 && (
            <Card title="Still due from earlier months" subtitle="Kept in their own month — not added to this one" pad={false}>
              <div className="list">
                {m.earlierDue.slice(0, 6).map((e) => (
                  <div className="list-row" key={e.key}>
                    <span className="stat-icon"><History size={16} /></span>
                    <div className="list-main">
                      <div className="list-title">{format(parseISO(`${e.key}-01`), 'MMMM yyyy')}</div>
                      <div className="list-sub">{e.count} unpaid bill{e.count > 1 ? 's' : ''}</div>
                    </div>
                    <div className="list-end">
                      <span className="strong tabular">{money(e.total, currency)}</span>
                      <Button
                        size="sm"
                        onClick={() => {
                          setMonth(parseISO(`${e.key}-01`));
                          setTab('invoices');
                        }}
                      >
                        View
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      </div>

      {clients.length === 0 && (
        <Card>
          <EmptyState
            icon={Users}
            title="Start by adding your clients"
            text="Add retainer clients with their monthly fee, and one-time project clients. Bills and payments are tracked per client."
            action={<Button variant="primary" icon={Plus} onClick={actions.addClient}>Add client</Button>}
          />
        </Card>
      )}
    </div>
  );
}
