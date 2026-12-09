// Standalone mode: the admin panel runs as a static site (no Express server).
// Requests the generated client sends to /api/admin/* are answered here, in the
// browser, by calling Supabase directly with the signed-in admin's own JWT and
// the PUBLIC publishable key. Authorization does not depend on this file: every
// admin_console_* RPC re-checks auth.uid()/is_admin() in the database, and
// Storage only serves a document after admin_console_document issues a ticket.

export interface StandaloneConfig { supabaseUrl: string; publishableKey: string }

const SECTIONS = new Set(['drivers', 'vehicles', 'incidents', 'support', 'trips', 'pricing']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const reasons: Record<string, string> = {
  revision_conflict: 'Otro cambio modificó el registro. Actualiza antes de decidir.',
  idempotency_conflict: 'La clave ya se utilizó para otra acción.',
  driver_has_active_trip: 'El conductor tiene un viaje activo. No se cambió su operación.',
  document_packet_incomplete: 'Faltan documentos aprobados y vigentes, acuerdos o vehículo activo.',
  driver_must_be_suspended: 'Suspende al conductor sin viaje activo antes de invalidar sus documentos.',
  invalid_transition: 'La transición no es válida para el estado actual.',
  document_expired: 'El documento está vencido.',
  assignee_not_admin: 'La persona asignada debe ser un administrador existente.',
  document_path_unsafe: 'La referencia del documento no es segura.',
};

class Fault extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export function safeDocumentPath(path: unknown): path is string {
  return typeof path === 'string' && path.length < 1000
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\//i.test(path)
    && !/[\\%?#]/.test(path) && !path.split('/').some(s => !s || s === '.' || s === '..');
}

export function documentMime(bytes: Uint8Array): string | null {
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n)) return 'image/png';
  if ([37, 80, 68, 70, 45].every((n, i) => bytes[i] === n)) return 'application/pdf';
  return null;
}

export function createStandaloneHandler(config: StandaloneConfig, baseFetch: typeof fetch = fetch.bind(globalThis)) {
  const base = config.supabaseUrl.replace(/\/$/, '');
  const key = config.publishableKey;

  async function supabase(token: string, path: string, init: RequestInit = {}) {
    const response = await baseFetch(base + path, {
      ...init, redirect: 'error', signal: AbortSignal.timeout(10_000),
      headers: { apikey: key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
    });
    const value: unknown = await response.json().catch(() => null);
    const detail = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    if (!response.ok) {
      if (response.status === 401) throw new Fault(401, 'unauthorized', 'Sesión inválida o vencida.');
      if (detail.code === '42501' || response.status === 403) throw new Fault(403, 'forbidden', 'Acceso exclusivo para administración.');
      if (detail.message === 'not_found') throw new Fault(404, 'not_found', 'No se encontró el registro.');
      if (typeof detail.message === 'string' && reasons[detail.message]) throw new Fault(409, detail.message, reasons[detail.message]);
      throw new Fault(503, 'admin_unavailable', 'No se pudo completar la operación. Revisa la conexión.');
    }
    return value;
  }
  const rpc = (token: string, name: string, args: Record<string, unknown>) =>
    supabase(token, `/rest/v1/rpc/${name}`, { method: 'POST', body: JSON.stringify(args) });

  async function authenticate(token: string) {
    const user = await supabase(token, '/auth/v1/user') as { id?: unknown };
    if (typeof user?.id !== 'string' || !UUID.test(user.id)) throw new Fault(401, 'unauthorized', 'Sesión inválida.');
    const rows = await supabase(token, `/rest/v1/profiles?select=id,role&id=eq.${encodeURIComponent(user.id)}`);
    if (!Array.isArray(rows) || rows.length !== 1 || rows[0]?.role !== 'admin' || rows[0]?.id !== user.id) {
      throw new Fault(403, 'forbidden', 'Esta cuenta no tiene acceso administrativo.');
    }
    const session = await rpc(token, 'admin_console_session', {}) as { actorId?: unknown };
    if (session?.actorId !== user.id) throw new Fault(403, 'forbidden', 'La identidad administrativa no coincide.');
    return session;
  }

  async function sign(token: string, path: string) {
    if (!safeDocumentPath(path)) throw new Fault(409, 'document_path_unsafe', 'Documento no disponible.');
    const encoded = path.split('/').map(encodeURIComponent).join('/');
    // Inspect only the first bytes; Storage RLS must accept the same JWT + ticket.
    const media = await baseFetch(`${base}/storage/v1/object/authenticated/driver-documents/${encoded}`, {
      redirect: 'error', signal: AbortSignal.timeout(10_000),
      headers: { apikey: key, Authorization: `Bearer ${token}`, Range: 'bytes=0-15' },
    });
    if (!media.ok) throw new Fault(503, 'admin_unavailable', 'No se pudo verificar el archivo privado.');
    const prefix = new Uint8Array(await media.arrayBuffer()).subarray(0, 8);
    const mime = documentMime(prefix);
    if (!mime || media.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== mime) {
      throw new Fault(409, 'unsafe_document_media', 'El contenido no coincide con una imagen o PDF permitido.');
    }
    const signed = await supabase(token, `/storage/v1/object/sign/driver-documents/${encoded}`,
      { method: 'POST', body: JSON.stringify({ expiresIn: 60 }) }) as { signedURL?: unknown };
    if (typeof signed?.signedURL !== 'string') throw new Fault(503, 'admin_unavailable', 'No se pudo generar el enlace privado.');
    const url = new URL(signed.signedURL.startsWith('/') ? '/storage/v1' + signed.signedURL : signed.signedURL, base);
    if (url.origin !== new URL(base).origin || !url.pathname.startsWith('/storage/v1/object/sign/driver-documents/')) {
      throw new Fault(503, 'admin_unavailable', 'Referencia privada inválida.');
    }
    return url.href;
  }

  const reasonOk = (value: unknown) => typeof value === 'string' && value.trim().length >= 10 && value.trim().length <= 1000;

  /** Answers one /api/admin/* request. `route` is the path after /api/admin. */
  return async function handle(route: string, search: URLSearchParams, init: RequestInit): Promise<Response> {
    const method = (init.method ?? 'GET').toUpperCase();
    if (route === '/config' && method === 'GET') {
      return json(200, { enabled: true, supabaseUrl: base, publishableKey: key });
    }
    try {
      const header = new Headers(init.headers).get('authorization') ?? '';
      const token = /^Bearer (\S+)$/i.exec(header)?.[1];
      if (!token) throw new Fault(401, 'unauthorized', 'Inicia sesión con una cuenta administrativa existente.');
      const session = await authenticate(token);
      const body = typeof init.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {};

      if (route === '/session' && method === 'GET') return json(200, session);
      if (route === '/overview' && method === 'GET') return json(200, await rpc(token, 'admin_console_overview', {}));
      if (route === '/assignees' && method === 'GET') return json(200, await rpc(token, 'admin_console_assignees', {}));
      if (route === '/records' && method === 'GET') {
        const section = search.get('section') ?? '';
        const offset = Number(search.get('offset') ?? 0), limit = Number(search.get('limit') ?? 25);
        if (!SECTIONS.has(section) || !Number.isInteger(offset) || !Number.isInteger(limit) || offset < 0 || limit < 1 || limit > 100) {
          return json(400, { error: 'Filtro o paginación inválidos.' });
        }
        return json(200, await rpc(token, 'admin_console_list', { p_section: section, p_offset: offset, p_limit: limit }));
      }
      const detail = /^\/records\/([a-z]+)\/([0-9a-f-]{36})$/i.exec(route);
      if (detail && method === 'GET') {
        if (!SECTIONS.has(detail[1]) || !UUID.test(detail[2])) return json(400, { error: 'Registro inválido.' });
        return json(200, await rpc(token, 'admin_console_detail', { p_section: detail[1], p_id: detail[2] }));
      }
      if (route === '/actions' && method === 'POST') {
        if (!reasonOk(body.reason)) return json(400, { error: 'Acción inválida. Incluye un motivo de al menos 10 caracteres.' });
        return json(200, await rpc(token, 'admin_console_action', { p_input: body }));
      }
      if (route === '/documents/open' && method === 'POST') {
        if (!reasonOk(body.reason)) return json(400, { error: 'Documento o motivo inválido.' });
        const issued = Date.now();
        const ref = await rpc(token, 'admin_console_document', { p_input: body }) as { path?: unknown };
        if (!safeDocumentPath(ref?.path)) throw new Fault(409, 'document_path_unsafe', 'No se puede abrir esta referencia.');
        const url = await sign(token, ref.path);
        return json(200, { url, expiresAt: new Date(issued + 60_000).toISOString() });
      }
      return json(404, { error: 'Ruta no encontrada.' });
    } catch (error) {
      const fault = error instanceof Fault ? error
        : new Fault(503, 'admin_unavailable', 'La operación no pudo verificarse. No se confirmó ningún cambio.');
      return json(fault.status, { code: fault.code, error: fault.message });
    }
  };
}

/** Routes fetch('/api/admin/...') to the in-browser handler; everything else is untouched. */
export function installStandaloneAdminApi(config: StandaloneConfig) {
  const original = window.fetch.bind(window);
  const handle = createStandaloneHandler(config, original);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(href, window.location.href);
    const marker = url.pathname.indexOf('/api/admin');
    if (url.origin === window.location.origin && marker >= 0) {
      const request = input instanceof Request ? input : null;
      const merged: RequestInit = {
        method: init?.method ?? request?.method,
        headers: init?.headers ?? request?.headers,
        body: init?.body ?? (request && request.method !== 'GET' ? await request.text() : undefined),
      };
      return handle(url.pathname.slice(marker + '/api/admin'.length) || '/', url.searchParams, merged);
    }
    return original(input, init);
  };
}
