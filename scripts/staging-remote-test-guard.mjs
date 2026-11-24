export const DAME_PON_PRODUCTION_PROJECT_REF = 'byexltskjqrorbfspshe';
export const DAME_PON_ALLOWED_STAGING_PROJECT_REFS = Object.freeze([
  'fjpqrshdavphgpmjgoyz',
]);

const WRITE_AUTHORIZATION_PREFIX = '--authorize-staging-writes=';
const STAGING_ENV = Object.freeze({
  projectRef: 'DAME_PON_STAGING_PROJECT_REF',
  supabaseUrl: 'DAME_PON_STAGING_SUPABASE_URL',
  publishableKey: 'DAME_PON_STAGING_PUBLISHABLE_KEY',
  passengerEmail: 'DAME_PON_STAGING_PASSENGER_EMAIL',
  passengerPassword: 'DAME_PON_STAGING_PASSENGER_PASSWORD',
  driverEmail: 'DAME_PON_STAGING_DRIVER_EMAIL',
  driverPassword: 'DAME_PON_STAGING_DRIVER_PASSWORD',
});

function reject(message) {
  throw new Error(`[DENEGADO] ${message}`);
}

/**
 * Resolve an explicitly authorized staging-only target for remote tests that
 * write data. This deliberately never reads the mobile app's production URL or
 * the legacy SUPABASE_RLS_* credentials.
 */
export function resolveStagingRemoteTestConfig(
  env = process.env,
  argv = process.argv.slice(2),
  { requireDriver = true } = {},
) {
  const requiredKeys = [
    STAGING_ENV.projectRef,
    STAGING_ENV.supabaseUrl,
    STAGING_ENV.publishableKey,
    STAGING_ENV.passengerEmail,
    STAGING_ENV.passengerPassword,
    ...(requireDriver
      ? [STAGING_ENV.driverEmail, STAGING_ENV.driverPassword]
      : []),
  ];
  const missing = requiredKeys.filter((key) => (
    typeof env[key] !== 'string' || env[key].trim() === ''
  ));
  if (missing.length) {
    reject(`Faltan variables específicas de staging: ${missing.join(', ')}.`);
  }

  const rawProjectRef = env[STAGING_ENV.projectRef];
  if (rawProjectRef !== rawProjectRef.trim()) {
    reject('La referencia de staging contiene espacios no válidos.');
  }
  const projectRef = rawProjectRef;
  if (projectRef === DAME_PON_PRODUCTION_PROJECT_REF) {
    reject('La referencia indicada es producción; este verificador solo admite staging.');
  }
  if (!DAME_PON_ALLOWED_STAGING_PROJECT_REFS.includes(projectRef)) {
    reject('La referencia de staging no está en la lista permitida.');
  }

  if (!argv.includes(`${WRITE_AUTHORIZATION_PREFIX}${projectRef}`)) {
    reject(`Falta autorización explícita para escribir en staging (${projectRef}).`);
  }

  const rawUrl = env[STAGING_ENV.supabaseUrl];
  if (rawUrl !== rawUrl.trim()) {
    reject('La URL específica de staging contiene espacios no válidos.');
  }
  const exactStagingUrl = `https://${projectRef}.supabase.co`;
  if (rawUrl !== exactStagingUrl && rawUrl !== `${exactStagingUrl}/`) {
    reject('La URL debe ser exactamente el host HTTPS de staging permitido.');
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    reject('La URL específica de staging no es válida.');
  }

  if (
    parsedUrl.protocol !== 'https:'
    || parsedUrl.username
    || parsedUrl.password
    || parsedUrl.port
    || parsedUrl.pathname !== '/'
    || parsedUrl.search
    || parsedUrl.hash
  ) {
    reject('La URL de staging debe ser HTTPS y no puede incluir credenciales, puerto, ruta, query ni fragmento.');
  }

  if (parsedUrl.hostname === `${DAME_PON_PRODUCTION_PROJECT_REF}.supabase.co`) {
    reject('La URL apunta a producción; se rechazó antes de crear el cliente.');
  }
  if (parsedUrl.hostname !== `${projectRef}.supabase.co`) {
    reject('El host de la URL no coincide exactamente con la referencia permitida de staging.');
  }

  const publishableKey = env[STAGING_ENV.publishableKey].trim();
  if (!publishableKey.startsWith('sb_publishable_')) {
    reject('La clave específica de staging debe ser una Publishable key.');
  }

  const passengerEmail = env[STAGING_ENV.passengerEmail].trim();
  const passengerPassword = env[STAGING_ENV.passengerPassword];
  const driverEmail = requireDriver ? env[STAGING_ENV.driverEmail].trim() : undefined;
  const driverPassword = requireDriver ? env[STAGING_ENV.driverPassword] : undefined;
  if (
    requireDriver
    && passengerEmail.toLowerCase() === driverEmail.toLowerCase()
  ) {
    reject('Las identidades de pasajero y conductor de ensayo deben ser distintas.');
  }

  return Object.freeze({
    projectRef,
    supabaseUrl: parsedUrl.origin,
    publishableKey,
    passengerEmail,
    passengerPassword,
    driverEmail,
    driverPassword,
  });
}
