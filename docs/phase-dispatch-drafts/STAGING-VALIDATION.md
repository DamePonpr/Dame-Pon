# Validación controlada de disponibilidad y cobertura

Estado auditado el 24 de noviembre de 2026. Este documento no autoriza cambios
remotos.

## Estado observado

- La conexión Supabase lista el proyecto principal de Dame Pon como
  `ACTIVE_HEALTHY`. La URL compartida de Replit y los dos `.env.production`
  móviles apuntan a ese proyecto.
- Existe la rama aislada `staging-phase4-phase5` con una referencia distinta y
  `with_data: false`. La lista de ramas la marca `MIGRATIONS_FAILED`; el preview
  de base aparece `ACTIVE_HEALTHY`.
- El historial consultable de esa rama contiene migraciones de Fases 4 y 5. El
  esquema visible incluye cotizaciones, pero no tablas/funciones de despacho ni
  control de cobertura. Tampoco las tiene el proyecto principal.
- Se consultaron los registros de Supabase para el intervalo del 21 de noviembre
  alrededor de la aplicación de migraciones y para las últimas 24 horas. No
  devolvieron errores coincidentes. El detalle de `MIGRATIONS_FAILED` no está
  disponible en el historial de migraciones mostrado; su causa sigue sin
  determinarse. No se debe resetear ni volver a aplicar migraciones para
  investigarla.
- La suite PostgreSQL local usa fixtures geográficos rectangulares. No importa
  los 901 segmentos oficiales ni valida límites municipales reales.

## Barrera contra escrituras accidentales

Los ocho verificadores remotos de pasajero/conductor llaman
`scripts/staging-remote-test-guard.mjs` antes de construir un cliente Supabase.
La guardia:

- Solo admite la referencia de staging codificada en su allowlist y exige que
  `DAME_PON_STAGING_PROJECT_REF` coincida exactamente con el host HTTPS
  `DAME_PON_STAGING_SUPABASE_URL`.
- Rechaza la referencia y host de producción, hosts parecidos, URL con
  credenciales, puerto, ruta, query o fragmento.
- Solo lee `DAME_PON_STAGING_*`; nunca usa como fallback
  `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` ni
  `SUPABASE_RLS_*`.
- Exige la Publishable key, identidades de ensayo separadas y la opción
  explícita por ejecución
  `--authorize-staging-writes=<referencia-allowlisted>`.
- No imprime ni escribe valores de claves, contraseñas o URL.

Los valores `DAME_PON_STAGING_*` deben existir solo en el entorno temporal de
una ejecución autorizada; no se deben añadir a `.env.production`, a archivos
versionados ni a las variables compartidas de las apps. La autorización por
argumento no reemplaza la aprobación humana para tocar staging.

Los verificadores remotos son manuales. `dev`, `build` y `build:publish` no los
ejecutan. El test estático comprueba ambas propiedades.

Después de reparar staging y recibir autorización, configurar variables
`DAME_PON_STAGING_*` en una terminal temporal —sin imprimirlas— y ejecutar cada
verificador directamente, por ejemplo:

```sh
node artifacts/dame-pon-pasajero/scripts/verify-rls-hardening.mjs \
  --authorize-staging-writes=fjpqrshdavphgpmjgoyz
```

El argumento debe acompañar cada ejecución que escriba. El verificador falla
antes de crear el cliente si falta la configuración, la referencia/host no
coinciden o no se pasó esa autorización.

## Ruta de preparación segura

1. No ejecutar `verify:*` hasta resolver `MIGRATIONS_FAILED` con diagnóstico
   de solo lectura desde el historial detallado del proveedor. No usar reset,
   rebase ni replay como método de diagnóstico.
2. Confirmar en la consola de Supabase que la rama sigue aislada, su referencia
   coincide con el allowlist y no se copió producción. No asumir que
   `with_data: false` significa que está vacía.
3. Revisar primero el SQL pendiente en
   `001_dispatch_availability_coverage.sql`. Aplicarlo únicamente a la rama de
   staging autorizada, después de corregir el fallo de migraciones.
4. Importar la geografía oficial en staging desde TIGER/Line 2026; verificar
   los 78 municipios, 901 piezas y 184 adyacencias, incluyendo límites
   ambiguos, geometrías inválidas y puntos fuera de Puerto Rico. No usar los
   rectángulos sintéticos como cobertura válida.
5. Mantener apagada la compuerta. Crear identidades/vehículos/documentos
   desechables dentro de staging y configurar allí variables
   `DAME_PON_STAGING_*` separadas. Ejecutar un verificador solo tras revisar el
   destino y pasar el argumento de autorización específico.
6. Probar SQL/RLS y RPC; además, comprobar las mismas denegaciones mediante
   REST y Realtime, autenticación real, aceptación concurrente, categorías,
   documentos, frescura GPS, los tres ámbitos y viajes dentro/fuera de ellos.
   Las pruebas locales no sustituyen esas verificaciones de API.
7. Desplegar `trip-push` únicamente después de la migración y comprobar que los
   destinatarios usan los mismos filtros de despacho. No encender la compuerta
   hasta que ambas apps compatibles y la función Edge estén desplegadas en
   staging y las pruebas pasen.

## Ejecución local y rollback

La suite `pnpm --filter @workspace/dame-pon-shared run test:dispatch-database`
crea un PostgreSQL temporal con `initdb`/`pg_ctl`, aplica localmente los
borradores y elimina su directorio temporal al terminar. No usa
`DATABASE_URL`, Supabase ni las variables de autenticación de la app. Prueba
RLS/RPC y concurrencia a nivel PostgreSQL, no PostgREST, Auth, Realtime ni
geografía oficial.

El rollback de staging debe ser correctivo y preservar filas:

1. Desactivar `enforcement_enabled`.
2. Mantener la versión anterior de las apps y los RPC legacy.
3. Corregir funciones/políticas aditivamente y volver a probar con la compuerta
   apagada.
4. No borrar geometría, viajes, asignaciones ni fixtures; no rebobinar/resetear
   migraciones.

Antes de un futuro despliegue hacen falta: causa de `MIGRATIONS_FAILED`
resuelta, geografía oficial importada y auditada, pruebas API/Realtime
autenticadas en staging, función Edge validada, aprobación del rollout por
cohortes y un plan de reversión documentado. No hay aprobación de tarifas
comerciales ni habilitación de cobros en este alcance.
