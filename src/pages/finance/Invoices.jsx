import React, { useMemo, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { Plus, FileText, Pencil, Trash2, Wallet, Search, X } from 'lucide-react';
import { money } from '../../lib/format';
import { Card, Button, Segmented, EmptyState, useConfirm } from '../../components/ui';
import { InvoiceStateBadge, deleteInvoice, monthLedger } from './shared';

export default function Invoices({ ledger, month, setMonth, currency, actions, reload, toast }) {
  const { clients, invoices, payments } = ledger;
  const confirm = useConfirm();
  const [view, setView] = useState('pending');
  const [f, setF] = useState(EMPTY_FILTERS);
  const setFilter = (patch) => setF((x) => ({ ...x, ...patch }));
  const clientMap = useMemo(() => Object.fromEntries(clients.map((c) => [c.id, c])), [clients]);
  const nameOf = (id) => clientMap[id]?.name || '—';
  const q = f.q.trim().toLowerCase();
  const active = Object.keys(EMPTY_FILTERS).some((k) => f[k] !== EMPTY_FILTERS[k]);

  const remove = async (inv) => {
    try {
      if (!(await deleteInvoice(inv, payments, currency, confirm))) return;
      toast('Bill deleted');
      reload();
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  // Shared filters (client, client type, search)
  const matchClient = (clientId) => {
    if (f.client && clientId !== f.client) return false;
    if (f.type && clientMap[clientId]?.client_type !== f.type) return false;
    return true;
  };

  // Everything here belongs to the selected month only (see monthLedger in shared.jsx)
  const ml = monthLedger(ledger, month);
  let rows = [];
  if (view === 'pending') rows = ml.bills.filter((i) => i.balance > 0);
  if (view === 'all' || view === 'month') rows = ml.bills;
  rows = rows.filter((i) => {
    if (!matchClient(i.client_id)) return false;
    if (f.status && i.state !== f.status) return false;
    if (f.from && i.issue_date < f.from) return false;
    if (f.to && i.issue_date > f.to) return false;
    if (q) {
      const hay = [nameOf(i.client_id), i.title, i.notes, String(i.amount), i.period_month].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  rows = sortBills(rows, f.sort, nameOf);

  let monthPayments = ml.receivedPayments;
  monthPayments = monthPayments.filter((p) => {
    if (!matchClient(p.client_id)) return false;
    if (f.from && p.paid_on < f.from) return false;
    if (f.to && p.paid_on > f.to) return false;
    if (q) {
      const bill = invoices.find((i) => i.id === p.invoice_id);
      const hay = [nameOf(p.client_id), bill?.title, p.method, p.reference, p.notes, String(p.amount)].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const total = rows.reduce((s, i) => s + (view === 'pending' ? i.balance : Number(i.is_cancelled ? 0 : i.amount)), 0);
  const isPayments = view === 'payments';

  return (
    <div className="stack">
      <div className="row-between wrap">
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { value: 'pending', label: `Due for ${format(month, 'MMM')}` },
            { value: 'all', label: `All ${format(month, 'MMM')} bills` },
            { value: 'payments', label: `Received in ${format(month, 'MMM')}` },
          ]}
        />
        <div className="row">
          <Button icon={Wallet} onClick={() => actions.addPayment()} disabled={!clients.length}>Record payment</Button>
          <Button variant="primary" icon={Plus} onClick={() => actions.addInvoice()} disabled={!clients.length}>New bill</Button>
        </div>
      </div>

      {ml.earlierDue.length > 0 && view !== 'payments' && (
        <div className="earlier-due">
          <span className="small">
            Still due from earlier months:{' '}
            {ml.earlierDue.slice(0, 4).map((e, idx) => (
              <React.Fragment key={e.key}>
                {idx > 0 && ' · '}
                <button type="button" className="link-btn" onClick={() => setMonth(parseISO(`${e.key}-01`))}>
                  {format(parseISO(`${e.key}-01`), 'MMM yyyy')} {money(e.total, currency)}
                </button>
              </React.Fragment>
            ))}
          </span>
        </div>
      )}

      <div className="card filter-bar">
        <label className="search-box">
          <Search size={16} />
          <input
            type="search"
            value={f.q}
            onChange={(e) => setFilter({ q: e.target.value })}
            placeholder={isPayments ? 'Search client, bill, UTR, amount' : 'Search client, bill, notes, amount'}
            aria-label="Search"
          />
          {f.q && (
            <button type="button" onClick={() => setFilter({ q: '' })} aria-label="Clear search"><X size={14} /></button>
          )}
        </label>
        <select className="select" value={f.client} onChange={(e) => setFilter({ client: e.target.value })} aria-label="Client">
          <option value="">All clients</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        <select className="select" value={f.type} onChange={(e) => setFilter({ type: e.target.value })} aria-label="Client type">
          <option value="">All client types</option>
          <option value="recurring">Recurring clients</option>
          <option value="one_time">One-time clients</option>
        </select>
        {!isPayments && (
          <select className="select" value={f.status} onChange={(e) => setFilter({ status: e.target.value })} aria-label="Status">
            <option value="">Any status</option>
            <option value="unpaid">Due</option>
            <option value="overdue">Overdue</option>
            <option value="partial">Part paid</option>
            <option value="paid">Paid</option>
            <option value="cancelled">Cancelled</option>
          </select>
        )}
        <div className="date-range">
          <input className="input" type="date" value={f.from} onChange={(e) => setFilter({ from: e.target.value })} aria-label={isPayments ? 'Received from' : 'Bill date from'} />
          <span>to</span>
          <input className="input" type="date" value={f.to} min={f.from || undefined} onChange={(e) => setFilter({ to: e.target.value })} aria-label={isPayments ? 'Received to' : 'Bill date to'} />
        </div>
        {!isPayments && (
          <select className="select" value={f.sort} onChange={(e) => setFilter({ sort: e.target.value })} aria-label="Sort">
            <option value="due">Sort: due date (oldest)</option>
            <option value="newest">Sort: newest bill</option>
            <option value="amount">Sort: highest balance</option>
            <option value="client">Sort: client A–Z</option>
          </select>
        )}
        {active && (
          <Button size="sm" variant="ghost" icon={X} onClick={() => setF(EMPTY_FILTERS)}>Clear filters</Button>
        )}
      </div>

      {view === 'payments' ? (
        <Card title="Payments received" subtitle={`${monthPayments.length} payments · ${money(monthPayments.reduce((s, p) => s + Number(p.amount), 0), currency)}`} pad={false}>
          {monthPayments.length === 0 ? (
            <EmptyState icon={Wallet} title={active ? 'No payments match your filters' : 'No payments recorded this month'} />
          ) : (
            <div className="table-wrap">
              <table className="table responsive">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Client</th>
                    <th>For</th>
                    <th>Method</th>
                    <th className="num">Amount</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {monthPayments.map((p) => (
                    <tr key={p.id}>
                      <td data-label="Date">{format(parseISO(p.paid_on), 'dd MMM')}</td>
                      <td data-label="Client" className="strong">{nameOf(p.client_id)}</td>
                      <td data-label="For" className="muted">{invoices.find((i) => i.id === p.invoice_id)?.title || 'Advance'}</td>
                      <td data-label="Method">{p.method}{p.reference ? ` · ${p.reference}` : ''}</td>
                      <td data-label="Amount" className="num strong text-green">{money(p.amount, currency)}</td>
                      <td data-label="">
                        <button className="icon-btn" onClick={() => actions.editPayment(p)} aria-label="Edit payment"><Pencil size={15} /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : (
        <Card
          title={view === 'pending' ? `Due for ${format(month, 'MMMM')}` : `${format(month, 'MMMM')} bills`}
          subtitle={`${rows.length} bill${rows.length === 1 ? '' : 's'} · ${money(total, currency)}${view === 'pending' ? ' to collect' : ''}`}
          pad={false}
        >
          {rows.length === 0 ? (
            <EmptyState
              icon={FileText}
              title={active ? 'No bills match your filters' : view === 'pending' ? `Nothing due for ${format(month, 'MMMM')}` : `No bills for ${format(month, 'MMMM')}`}
              text={!clients.length ? 'Add a client first.' : ''}
              action={active && <Button size="sm" onClick={() => setF(EMPTY_FILTERS)}>Clear filters</Button>}
            />
          ) : (
            <div className="table-wrap">
              <table className="table responsive">
                <thead>
                  <tr>
                    <th>Client</th>
                    <th>Bill</th>
                    <th>Due</th>
                    <th className="num">Amount</th>
                    <th className="num">Received</th>
                    <th className="num">Balance</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((i) => (
                    <tr key={i.id} style={i.is_cancelled ? { opacity: 0.5 } : undefined}>
                      <td data-label="Client" className="strong">{nameOf(i.client_id)}</td>
                      <td data-label="Bill">{i.title}</td>
                      <td data-label="Due">{format(parseISO(i.due_date), 'dd MMM yy')}</td>
                      <td data-label="Amount" className="num">{money(i.amount, currency)}</td>
                      <td data-label="Received" className="num muted">{money(i.paid, currency)}</td>
                      <td data-label="Balance" className="num strong">{money(i.balance, currency)}</td>
                      <td data-label="Status"><InvoiceStateBadge state={i.state} /></td>
                      <td data-label="">
                        <div className="row" style={{ justifyContent: 'flex-end', gap: 6 }}>
                          {i.balance > 0 && (
                            <Button size="sm" variant="primary" onClick={() => actions.addPayment({ client_id: i.client_id, invoice_id: i.id })}>
                              Mark paid
                            </Button>
                          )}
                          {!i.is_cancelled && (
                            <button className="icon-btn" onClick={() => actions.editInvoice(i)} aria-label="Edit bill" title="Edit bill"><Pencil size={15} /></button>
                          )}
                          <button className="icon-btn" onClick={() => remove(i)} aria-label="Delete bill" title="Delete bill"><Trash2 size={15} color="var(--red)" /></button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

const EMPTY_FILTERS = { q: '', client: '', type: '', status: '', from: '', to: '', sort: 'due' };

function sortBills(list, sort, nameOf) {
  const out = list.slice();
  if (sort === 'newest') out.sort((a, b) => b.issue_date.localeCompare(a.issue_date));
  else if (sort === 'amount') out.sort((a, b) => b.balance - a.balance || Number(b.amount) - Number(a.amount));
  else if (sort === 'client') out.sort((a, b) => nameOf(a.client_id).localeCompare(nameOf(b.client_id)) || a.due_date.localeCompare(b.due_date));
  else out.sort((a, b) => a.due_date.localeCompare(b.due_date));
  return out;
}
