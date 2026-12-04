# Borradores de disponibilidad y cobertura (no aplicados)

Estos archivos están fuera de `supabase/migrations/` a propósito. No se han
ejecutado contra Supabase ni staging. La cobertura y la nueva disponibilidad
siguen apagadas y no son operativas en el backend actual.

## Qué prepara

- Disponibilidad autenticada para el pasajero, que devuelve solo tipo de
  vehículo, rango observado de plazas, cantidad de vehículos elegibles y hora
  de comprobación. No devuelve conductor, placa, documentos, coordenadas ni ETA.
- Comprobaciones de categoría, aprobación, presencia online, vigencia documental,
  GPS fresco cuando su propia compuerta está activada, vehículo activo y los dos
  municipios de los extremos.
- Solicitud RPC idempotente, sin tarifa ni cobro; la aceptación bloquea viaje,
  conductor y vehículo, vuelve a validar cobertura/categoría y conserva el
  vehículo asignado. Una compuerta apagada preserva el `accept_trip` y el modo
  legacy existentes. Con la compuerta encendida, inserciones REST antiguas no
  pueden omitir la validación.
- Tres ámbitos exclusivos para conductores, anclados a `Pueblo activo`:
  `municipality` (recogida y destino en ese municipio), `neighbors` (ambos
  extremos en el municipio ancla o un limítrofe oficial), `island` (ambos en
  Puerto Rico). No cambia Municipio base ni Pueblo activo.
- La app pasajero consume el catálogo agregado del RPC, descarta respuestas de
  ruta distinta y vence la disponibilidad a los 30 segundos. Sin respuesta
  válida, categoría elegible o cotización requerida, el CTA queda bloqueado.
  El flujo legacy que no selecciona categoría conserva su RPC/insert anterior
  mientras la compuerta de despacho siga apagada.
- La app conductor muestra las tres modalidades, pero solo permite cambiarlas
  cuando el servidor confirma aprobación, compuerta activa y geografía completa;
  el cambio durante un viaje activo se rechaza también en SQL.

## Fuente geográfica

La fuente es U.S. Census TIGER/Line 2026, Puerto Rico County Subdivisions:

`https://www2.census.gov/geo/tiger/TIGER2026/COUSUB/tl_2026_72_cousub.zip`

SHA-256 verificado: `0bfe04ea11a77fcee2e2e4bb709941de5641cb183589d7ba259b038c98ed19f0`.
Los 78 FIPS de condado-equivalente enlazan con municipios existentes. Las 901
subdivisiones definidas se unen por ese FIPS para formar los polígonos
municipales. Las 184 parejas limítrofes se derivaron de segmentos fronterizos
compartidos de esos polígonos; no se usaron centroides ni radios. Los registros
de agua/no definidos (`COUSUBFP=00000` o `CLASSFP=Z9`) se excluyeron.

La migración solo prepara el esquema, el crosswalk y la relación de adyacencia.
No incluye polígonos activos. Sin importar y validar las 901 geometrías, las
funciones de clasificación, disponibilidad, selección y aceptación fallan
cerrado. `scripts/prepare-pr-dispatch-geography.py` solo verifica el ZIP local
y exporta CSV; no descarga datos ni abre conexión a una base.

La suite repetible de despacho/cotización se ejecuta con
`pnpm --filter @workspace/dame-pon-shared run test:dispatch-database`. Crea un
PostgreSQL desechable local con `initdb`/`pg_ctl`; no lee `DATABASE_URL`, no
conecta a Supabase y destruye únicamente su directorio temporal al terminar.

Ejemplo de preparación local (el ZIP y el CSV deben permanecer fuera del repo):

```sh
python3 scripts/prepare-pr-dispatch-geography.py \
  --zip /tmp/tl_2026_72_cousub.zip \
  --output /tmp/dispatch-parts.csv \
  --verify-migration
```

## Rollout pendiente

1. Revisar el borrador en una copia desechable de PostgreSQL y staging aprobado.
2. Aplicar allí la migración por un operador, importar el CSV validado y
   comprobar 78 municipios, 901 piezas y 184 adyacencias, límites, huecos y
   puntos de frontera ambiguos. Las 78 filas del catálogo local deben coincidir.
3. Activar primero una versión geográfica y probar RPC/RLS/Realtime con cuentas
   de pasajero y conductor de ensayo; confirmar privacidad de documentos, GPS,
   placa y PIN mediante REST directo, no solo la app.
4. Probar viajes dentro/fuera de cobertura, conductores viejos sin configuración,
   GPS y documentos vencidos, cambios simultáneos y aceptación concurrente.
5. Desplegar la nueva función Edge `trip-push` después del SQL. Su nueva RPC
   `get_dispatch_push_targets` conserva la lista GPS vigente con la compuerta
   apagada y aplica categoría/cobertura/documentos cuando se habilita. La
   función Edge local todavía no está desplegada.
6. Habilitar la compuerta inicialmente solo a cohortes internas. No habilitarla
   hasta que push/despacho use los mismos filtros y ambas apps compatibles estén
   disponibles. Mantener los RPC de legacy mientras dure la transición.
7. Si falla, apagar `enforcement_enabled` y volver a la versión móvil anterior.
   La reversión de emergencia es correctiva: conserva filas, geometría y
   asignaciones; no borra datos ni rebobina migraciones.

La cotización comercial sigue gobernada por la Fase 4. El ejemplo de `fare_rules`
no se convierte en tarifa. Si la compuerta de cotizaciones está encendida, el
RPC de disponibilidad no crea una solicitud sin cotización aprobada y vigente.
Las categorías sin regla cotizable no deben confirmar una reserva en ese modo.

## Limitaciones conocidas antes de habilitar

- No hay despliegue ni prueba en staging en este cambio; tampoco hay datos
  geométricos importados a Supabase.
- La nueva llamada de `trip-push` está en el código local y cuenta con prueba de
  contrato; su despliegue y una prueba integrada de notificación en staging
  siguen pendientes antes de encender despacho.
- La fotografía del vehículo se exige porque el cliente actual la registra
  como documento, aunque el enum desplegado no la incluía; la migración agrega
  el valor sin tocar filas existentes.
- `neighbors` no se habilita si no hay adyacencias oficiales para el Pueblo
  activo. Las coordenadas fuera, sobre frontera o sin polígono único no se
  asignan a un municipio.
- No hay ETA de recogida ni cobros. La distancia/ETA OSRM de la ruta del pasajero
  no se interpreta como llegada del conductor o importe.
