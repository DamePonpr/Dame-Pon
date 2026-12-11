import { useCallback, useEffect, useState } from 'react';
import { Car } from 'lucide-react';
import { PageHeader } from '@/components/shell';
import { EmptyState, InlineError, SkeletonRows } from '@/components/admin-ui';
import { useAuth } from '@/lib/auth';

// Trips not yet finished, oldest first. Requests with no driver expire on
// their own after 5 minutes; anything else that looks stuck can be cancelled
// here without fee, with a reason kept in the audit log.

type Row = {
  id: string; status: string; requested_at: string; accepted_at: string | null; started_at: string | null;
  pickup_address: string | null; dropoff_address: string | null; fare_estimate: number | null;
  passenger_name: string | null; driver_name: string | null;
};

const STATUS: Record<string, string> = {
  requested: 'Buscando conductor', offered: 'Buscando conductor', accepted: 'Conductor en camino',
  arrived: 'Conductor llegó', in_progress: 'En viaje',
};
// How long each state may last before it looks stuck (minutes).
const STUCK_AFTER: Record<string, number> = { requested: 5, offered: 5, accepted: 45, arrived: 20, in_progress: 180 };
const ERRORS: Record<string, string> = {
  admin_required: 'Tu cuenta no tiene permiso de administración.',
  admin_console_audit_reason_check: 'Escribe un motivo de al menos 10 letras.',
  trip_already_closed: 'Ese viaje ya había terminado o se canceló.',
  trip_not_found: 'No encontramos ese viaje.',
};
const explain = (message: string) => Object.entries(ERRORS).find(([code]) => message.includes(code))?.[1] ?? message;
const since = (row: Row) => row.started_at ?? row.accepted_at ?? row.requested_at;
const minutes = (iso: string, now: number) => Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
const ago = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`);

function TripRow({ row, now, onDone }: { row: Row; now: number; onDone: () => void }) {
  const { client } = useAuth();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const age = minutes(since(row), now);
  const stuck = age >= (STUCK_AFTER[row.status] ?? 60);
  const cancel = async () => {
    setBusy(true); setError('');
    const { error: rpcError } = await client.rpc('admin_cancel_trip', { p_trip: row.id, p_reason: reason });
    setBusy(false);
    if (rpcError) { setError(explain(rpcError.message)); return; }
    setReason(''); onDone();
  };
  return (
    <div data-testid={`active-trip-${row.id}`} className="grid gap-3 border-b border-border px-5 py-5 sm:px-8 lg:grid-cols-[1fr_1.3fr_1.2fr]">
      <div>
        <p className="font-semibold">{STATUS[row.status] ?? row.status}</p>
        <p className={`text-sm ${stuck ? 'font-bold text-destructive' : 'text-muted-foreground'}`}>
          {stuck ? 'Parece pegado · ' : ''}hace {ago(age)}
        </p>
        <p className="font-mono text-xs text-muted-foreground">{row.id.slice(0, 8)}</p>
      </div>
      <div className="text-sm">
        <p><span className="text-muted-foreground">De:</span> {row.pickup_address ?? '—'}</p>
        <p><span className="text-muted-foreground">A:</span> {row.dropoff_address ?? '—'}</p>
        <p className="text-muted-foreground">
          Pasajero: {row.passenger_name || 'Sin nombre'} · Conductor: {row.driver_name || 'Ninguno'}
          {row.fare_estimate != null ? ` · $${Number(row.fare_estimate).toFixed(2)}` : ''}
        </p>
      </div>
      <div className="grid gap-2">
        <input className="rounded-lg border border-border bg-background px-3 py-2 text-sm" placeholder="Motivo para cancelar (mín. 10 letras)"
          value={reason} onChange={e => setReason(e.target.value)} />
        <button className="inline-flex items-center justify-center rounded-lg border border-destructive px-3 py-2 text-sm font-semibold text-destructive disabled:opacity-50"
          disabled={busy || reason.trim().length < 10} onClick={() => void cancel()}>
          {busy ? 'Cancelando…' : 'Cancelar viaje (sin cargo)'}
        </button>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
    </div>
  );
}

export default function ActiveTripsPage() {
  const { client } = useAuth();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(Date.now());
  const load = useCallback(async () => {
    setLoading(true); setError('');
    const { data, error: rpcError } = await client.rpc('admin_active_trips');
    setLoading(false); setNow(Date.now());
    if (rpcError) { setError(explain(rpcError.message)); return; }
    setRows((data ?? []) as Row[]);
  }, [client]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 30_000);
    return () => clearInterval(timer);
  }, [load]);
  return (
    <div>
      <PageHeader eyebrow="Operación" title="Viajes en curso"
        body="Viajes que todavía no terminan, del más viejo al más nuevo. Una solicitud sin conductor se cancela sola a los 5 minutos. Si algo se ve pegado, cancélalo aquí con un motivo; no se le cobra al pasajero."
        right={<button className="rounded-lg border border-border px-3 py-2 text-sm font-semibold" disabled={loading} onClick={() => void load()}>{loading ? 'Actualizando…' : 'Actualizar'}</button>} />
      {error ? <InlineError message={error} onRetry={() => void load()} retrying={loading} />
        : !rows ? <SkeletonRows />
        : !rows.length ? <EmptyState icon={<Car className="size-5" />} title="Nada en curso" body="No hay viajes activos ahora mismo." />
        : rows.map(row => <TripRow key={row.id} row={row} now={now} onDone={() => void load()} />)}
    </div>
  );
}
