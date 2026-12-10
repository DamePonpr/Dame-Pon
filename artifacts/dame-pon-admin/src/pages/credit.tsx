import { useCallback, useEffect, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { PageHeader } from '@/components/shell';
import { EmptyState, InlineError, SkeletonRows } from '@/components/admin-ui';
import { useAuth } from '@/lib/auth';

// "Fiar el viaje": an admin approves a limit per passenger, records payments,
// and sees what each one owes. Every RPC re-checks admin rights and audits.

type Credit = { active: boolean; limit_cents: number; owed_cents: number; reserved_cents: number; available_cents: number };
type Row = { passenger_id: string; full_name: string | null; email: string | null; phone: string | null; credit: Credit };

const usd = (cents: number) => new Intl.NumberFormat('es-PR', { style: 'currency', currency: 'USD' }).format(cents / 100);
const toCents = (text: string) => { const n = Number(text.replace(/[$,\s]/g, '')); return Number.isFinite(n) ? Math.round(n * 100) : NaN; };
const btn = 'inline-flex items-center justify-center rounded-lg px-3 py-2 text-sm font-semibold transition disabled:opacity-50';
const input = 'rounded-lg border border-border bg-background px-3 py-2 text-sm';
const ERRORS: Record<string, string> = {
  admin_required: 'Tu cuenta no tiene permiso de administración.',
  admin_console_audit_reason_check: 'Escribe un motivo de al menos 10 letras.',
  passenger_not_found: 'No encontramos a ese pasajero.',
  invalid_input: 'Revisa el límite (entre $0 y $1,000).',
  credit_payments_amount_cents_check: 'El abono debe ser entre $0.01 y $1,000.',
};
const explain = (message: string) => Object.entries(ERRORS).find(([code]) => message.includes(code))?.[1] ?? message;

function PassengerCredit({ row, onSaved }: { row: Row; onSaved: () => void }) {
  const { client } = useAuth();
  const [limit, setLimit] = useState((row.credit.limit_cents / 100).toFixed(2));
  const [active, setActive] = useState(row.credit.active || row.credit.limit_cents === 0);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('cash');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn: string, args: Record<string, unknown>) => {
    setBusy(true); setError('');
    const { error: rpcError } = await client.rpc(fn, args);
    setBusy(false);
    if (rpcError) { setError(explain(rpcError.message)); return; }
    setReason(''); setAmount(''); onSaved();
  };
  const c = row.credit;
  return (
    <div data-testid={`credit-row-${row.passenger_id}`} className="grid gap-3 border-b border-border px-5 py-5 sm:px-8 lg:grid-cols-[1.2fr_1fr_1.6fr]">
      <div>
        <p className="font-semibold">{row.full_name || 'Sin nombre'}</p>
        <p className="text-xs text-muted-foreground">{row.email}{row.phone ? ` · ${row.phone}` : ''}</p>
        <p className="mt-2 text-xs">
          <span className={c.active ? 'text-emerald-700' : 'text-muted-foreground'}>{c.active ? 'Crédito activo' : c.limit_cents ? 'Crédito suspendido' : 'Sin crédito'}</span>
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Límite</dt><dd className="font-mono">{usd(c.limit_cents)}</dd>
        <dt className="text-muted-foreground">Debe</dt><dd className={`font-mono ${c.owed_cents > 0 ? 'font-bold text-[hsl(14_75%_45%)]' : ''}`}>{usd(Math.max(0, c.owed_cents))}</dd>
        <dt className="text-muted-foreground">En viaje</dt><dd className="font-mono">{usd(c.reserved_cents)}</dd>
        <dt className="text-muted-foreground">Disponible</dt><dd className="font-mono">{usd(c.available_cents)}</dd>
      </dl>
      <div className="grid gap-2">
        <input className={input} placeholder="Motivo (obligatorio, mín. 10 letras)" value={reason} onChange={e => setReason(e.target.value)} />
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-muted-foreground">Límite $</label>
          <input className={`${input} w-24`} inputMode="decimal" value={limit} onChange={e => setLimit(e.target.value)} />
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} /> Activo</label>
          <button className={`${btn} bg-primary text-primary-foreground`} disabled={busy}
            onClick={() => void run('admin_set_credit', { p_passenger: row.passenger_id, p_limit_cents: toCents(limit), p_active: active, p_reason: reason })}>
            Guardar crédito
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-muted-foreground">Abono $</label>
          <input className={`${input} w-24`} inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
          <select className={input} value={method} onChange={e => setMethod(e.target.value)}>
            <option value="cash">Efectivo</option><option value="ath_movil">ATH Móvil</option>
            <option value="zelle">Zelle</option><option value="card">Tarjeta</option><option value="other">Otro</option>
          </select>
          <button className={`${btn} border border-border`} disabled={busy || !amount}
            onClick={() => void run('admin_record_credit_payment', { p_passenger: row.passenger_id, p_amount_cents: toCents(amount), p_method: method, p_reason: reason })}>
            Registrar abono
          </button>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
    </div>
  );
}

export default function CreditPage() {
  const { client } = useAuth();
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const load = useCallback(async (q: string) => {
    setLoading(true); setError('');
    const { data, error: rpcError } = await client.rpc('admin_credit_list', { p_search: q || null });
    setLoading(false);
    if (rpcError) { setError(explain(rpcError.message)); return; }
    setRows((data ?? []) as Row[]);
  }, [client]);
  useEffect(() => { void load(''); }, [load]);
  const totalOwed = (rows ?? []).reduce((sum, r) => sum + Math.max(0, r.credit.owed_cents), 0);
  return (
    <div>
      <PageHeader eyebrow="Pagos" title="Fiao" body="Aprueba cuánto le puedes fiar a cada pasajero y registra sus abonos. Cada cambio queda auditado con tu motivo. Recuerda: al conductor se le paga su 70 % aunque el viaje sea fiado."
        right={rows && <p className="font-mono text-sm">Total que te deben: <b>{usd(totalOwed)}</b></p>} />
      <form className="flex gap-2 border-b border-border px-5 py-4 sm:px-8" onSubmit={e => { e.preventDefault(); void load(search.trim()); }}>
        <input data-testid="input-credit-search" className={`${input} flex-1`} placeholder="Buscar pasajero por nombre, correo o teléfono" value={search} onChange={e => setSearch(e.target.value)} />
        <button className={`${btn} bg-primary text-primary-foreground`} disabled={loading}>{loading ? 'Buscando…' : 'Buscar'}</button>
      </form>
      {error ? <InlineError message={error} onRetry={() => void load(search.trim())} retrying={loading} />
        : !rows ? <SkeletonRows />
        : !rows.length ? <EmptyState icon={<BookOpen className="size-5" />} title="Sin pasajeros" body="No encontramos pasajeros con esa búsqueda." />
        : rows.map(row => <PassengerCredit key={row.passenger_id} row={row} onSaved={() => void load(search.trim())} />)}
    </div>
  );
}
