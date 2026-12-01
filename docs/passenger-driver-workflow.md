# Planificador de viajes y logística del conductor

Estado de entrega: implementación local verificada, con publicación e integración pendientes, 1 de diciembre de 2026. Repositorio comprobado: `DamePonpr/Dame-Pon`. Rama de trabajo: `feat/passenger-trip-planner-20261122`, creada desde `main` en `101600c3eca8b621ab6820a79b76f3fcc3a402b0`. Commit de implementación: `cfbb8bb2a99de0cbad3574db8150ca31733ce158`.

El entorno anterior se abrió sin sus carpetas de trabajo. Esta implementación se reconstruyó sobre el código del repositorio en `/workspace/Dame-Pon`. Las pruebas y bundles descritos en la conversación del 24 de noviembre no están disponibles en esta copia y no se cuentan como verificaciones de esta entrega. Los resultados siguientes deben corresponder a ejecuciones y archivos actuales.

## Pantallas implementadas

1. **Inicio:** mapa, historial y campo «¿A dónde vas?». Abrir el planificador no solicita un viaje.
2. **Planifica tu viaje:** origen GPS o manual, destino, búsqueda Photon, selección de una sugerencia real, edición e intercambio. Escribir invalida la selección anterior. Atrás conserva el borrador durante la sesión. Solo se ofrece viaje inmediato: no se inventó programación de viajes.
3. **Vista previa:** ruta por carretera OSRM con kilómetros, duración del trayecto, estados de carga/error y reintento. La integración nativa entrega la geometría a MapLibre, coloca los extremos y ajusta la cámara al recorrido completo. Un error de proveedor no se sustituye por kilómetros en línea recta.
4. **Elige un viaje:** panel inferior expandible, con confirmación fija. Solo aparece `sedan`, presentada como Dame Pon con automóvil genérico. No se inventan capacidades, disponibilidad, minutos de recogida ni otras categorías. La recogida permanece por confirmar; la duración de carretera se identifica como duración del trayecto.
5. **Pago:** efectivo, único método admitido por el contrato actual. No se muestran tarjetas ficticias ni se realizan cobros. El backend actual no tiene una columna admitida para guardar `payment_method` por viaje; el borrador sí valida la elección.
6. **Confirmación:** «Confirmar y solicitar Dame Pon» es la única acción que crea la solicitud. Revalida sesión, puntos, ruta vigente y coincidente, categoría, efectivo y cotización cuando sea obligatoria. Tras solicitar, se reutiliza el flujo existente de asignación, seguimiento, finalización e historial.

Las rutas anteriores `find-ride`, `confirm-ride`, `book-ride` y el componente `Payment` entran al mismo planificador y no conservan un camino de creación independiente. La ruta `app/(root)/(tabs)/home.tsx` ya delegaba en `PassengerHome` y se revisó sin necesitar cambios adicionales.

No se recibió el video `Screen_Recording_20261122_125708_Uber.mp4` ni el PDF mencionado. Se siguió la secuencia escrita; no se afirma una comparación visual con referencias que no estuvieron disponibles.

## Datos derivados y confirmación única

Los cambios de puntos invalidan la selección, ruta y cotización anteriores. La ruta tiene un vencimiento de cinco minutos. La selección de categoría y pago se comprueba mediante la misma política antes de enviar; no se admiten valores que el contrato no soporta.

La app conserva un UUID para la intención original, utiliza bloqueo síncrono contra doble pulsación y comprueba inicialmente si ya existe un viaje activo. El modo legacy utiliza ese UUID como `trips.id`; los reintentos buscan el mismo viaje del mismo pasajero y verifican los extremos. La cotización obligatoria conserva su ID y clave originales para la recuperación. Una respuesta perdida no es prueba de que el viaje no se creó: se mantienen los datos y se ofrece comprobar esa solicitud.

Mientras el resultado es incierto, editar o sustituir la intención queda bloqueado. Un rechazo definitivo permite corregir o actualizar los datos; un rechazo `quote_expired` invalida esa cotización. La cotización, el precio y la duración enviados por la app no sustituyen las comprobaciones del servidor.

El borrador con direcciones y la intención permanecen en memoria. No se presenta una recuperación duradera después de que Android termine el proceso. Si el despliegue rechaza la inserción de `trips.id`, el cliente devuelve el error sin repetir una inserción omitiendo la clave.

Sin cotización comercial activa, el modo legacy muestra el estado correspondiente y no fija un importe ficticio. En modo obligatorio, la ausencia o invalidez de cotización bloquea solicitar. Este trabajo no aprueba ni activa tarifas comerciales.

## Preferencias del conductor

Se prepararon dos controles independientes:

- Al aceptar: regresar al municipio inicial de la jornada o quedarse en el municipio del destino; la opción se elige antes de una confirmación explícita de aceptación.
- Cobertura: municipio activo, municipio inicial de la jornada y sus limítrofes verificados, o toda la isla.

El municipio inicial se fija con el primer viaje **iniciado** en la fecha del servidor `America/Puerto_Rico`. Un viaje aceptado pero cancelado sin iniciar no establece el origen diario. No equivale al municipio base permanente. Al completar el viaje, el servidor aplica la elección vinculada a ese viaje; no crea un viaje de regreso ni un cobro.

La capacidad se consulta con el JWT del usuario mediante `get_driver_work_context`, `set_driver_work_coverage` y `accept_trip_with_preferences`. Una función ausente permite conservar el funcionamiento anterior; un fallo de red o autorización de una capacidad existente no autoriza saltarse el nuevo control.

El [borrador SQL](driver-logistics-drafts/001_driver_work_preferences.sql) está fuera de las migraciones automáticas y empieza con activación apagada. El catálogo de pueblos limítrofes empieza vacío y requiere fuente, revisión y aprobación. No se infieren pueblos vecinos mediante una distancia aproximada. Las guardas de lectura y aceptación incluyen caminos anteriores y conservan los controles existentes de aprobación, GPS y PIN.

El clasificador municipal heredado usa centros aproximados; este trabajo no lo convierte en límites administrativos aprobados. La cobertura limítrofe no puede activarse sin el primer viaje iniciado de la jornada y un catálogo revisado para ese origen. Si queda seleccionada de una jornada anterior, el conductor debe elegir municipio activo o toda la isla para iniciar el primer viaje del nuevo día. Estas limitaciones deben resolverse operativamente antes de habilitar la capacidad.

## Verificaciones de esta copia

Los resultados siguientes proceden de ejecuciones del 1 de diciembre en `generated-artifacts/passenger-workflow-verification/`. Los grupos de pruebas son subconjuntos de la suite completa y no deben sumarse de nuevo. Un control pendiente no cuenta como aprobado.

| Comprobación | Estado actual | Alcance |
| --- | --- | --- |
| Política del plan y borrador | 13 pruebas aprobadas; 0 fallos, omitidas o canceladas | Valores admitidos, puntos, ruta/vencimiento, cotización, UUID, edición, GPS tardío, atrás, copia de intención, doble envío y recuperación. |
| Búsqueda, mapa y servicio de solicitud | 54 pruebas aprobadas | Entrada de direcciones, contrato OSRM, vencimiento de ruta, adaptador nativo y solicitud idempotente; componentes y servicios controlados. |
| Conductor y borrador SQL | 34 pruebas aprobadas | Decisión, hook, cliente RPC y 12 pruebas en PostgreSQL local desechable, sin TCP. Comprueban activación apagada, RLS, cobertura, inicio de jornada, aceptación concurrente y conservación de GPS/PIN; no equivalen a un despliegue remoto con JWT reales. |
| Suite automatizada completa | 271/271 pruebas aprobadas en 35 archivos; 0 fallos, omitidas, canceladas o pendientes | `full-suite/results.json` y logs TAP; un proceso serial por archivo. No se suman resultados de noviembre. |
| Typechecks | 6/6 proyectos con código de salida 0 | Compartidos, pasajero, conductor, API, administración y scripts; `typechecks.json`. |
| Navegador de pruebas | 11/11 escenarios aprobados; 0 errores de página | UI exportada real con backend, GPS, direcciones, rutas y cotizaciones sintéticos; tráfico limitado a loopback; `browser-results.json` y 11 capturas. |
| Bundles web | 2 exportaciones verificadas | `exports.json`: modo obligatorio con gate `true`, legacy con gate `false`, sin reescribir el código fuente ni el bundle para las pruebas. |
| Bundles Android/iOS | 4/4 exportaciones aprobadas: pasajero y conductor en Android e iOS | `native-exports.json` registra código de salida 0, Metro/Hermes y los archivos de salida existentes. Son JavaScript y recursos, sin APK ni publicación. |
| MapLibre sobre GPU, teclado/gestos y Android físico | No ejecutados para este cambio | La vista web usa un placeholder y no demuestra renderizado GL nativo. |

El navegador comprobó la secuencia de selección, ruta, panel, categoría, efectivo y confirmación; conservación al volver, edición e intercambio; GPS denegado y recuperación de rutas; fallo de búsqueda; cotización ausente, inválida, vencida y rechazada por el servidor; recuperación de respuesta perdida en ambos modos; entradas antiguas al planificador; y panel sin desbordamiento horizontal. Los servicios sintéticos permiten observar cada solicitud y viaje sin crear datos remotos. La suite incluye también las pruebas del actor de inicio del pasajero y de recuperación de cotización. La integración visual de MapLibre sigue necesitando una prueba nativa.

### Matriz de los doce requisitos solicitados

| Requisito | Verificación preparada | Estado de evidencia actual |
| --- | --- | --- |
| Selección de origen y destino | Política y borrador; selección de resultados en navegador | Aprobado en pruebas y navegador aislado; escribir sin seleccionar no habilita la revisión ni crea un viaje. |
| Sugerencias de direcciones | Photon con cancelación, edición y respuestas obsoletas | Componente aprobado; navegador comprueba selección y fallo de búsqueda con respuestas sintéticas. |
| Ruta y mapa | Contrato OSRM, invalidación y entrega de geometría/cámara al adaptador | Pruebas de servicio/adaptador y ruta en navegador aprobadas; renderizado GL nativo pendiente. |
| Panel inferior | Apertura/expansión y confirmación visible | Navegador aprobado en pantalla pequeña y escritorio; gesto, teclado y panel nativos pendientes. |
| Categoría | `sedan` seleccionable y rechazo de valores no soportados | Política aprobada; solo existe una categoría real. |
| Cambio de puntos | Edición/intercambio y nueva identidad; invalidación de ruta/cotización | Política, borrador y navegador aprobados; se recalculan ruta y cotización tras cambiar el destino. |
| Pago | Solo efectivo; bloqueo de tarjeta no integrada | Política y UI aprobadas; no aparece tarjeta y el viaje queda con pago pendiente, sin cobro. |
| Confirmación única | Bloqueo síncrono, UUID, pérdida de respuesta, reintento/concurrencia | Pruebas de borrador, servicio y navegador aprobadas; doble confirmación y recuperación dejan un solo viaje en cada modo. |
| Atrás | Conservación de direcciones y entradas anteriores al planificador | Borrador y navegación de UI aprobados; `find-ride`, `confirm-ride` y `book-ride` no crean solicitudes al abrirse. |
| Conexión y GPS denegado | Permiso denegado, entrada manual y fallos/reintento Photon/OSRM | Navegador controlado aprobado; permiso, GPS y redes reales en dispositivo pendientes. |
| Sin tarifa comercial | Legacy sin precio ficticio ni consulta de tarifa de ejemplo | UI aprobada: no consulta cotizaciones y crea el viaje sintético con estimado nulo. |
| Cotización obligatoria | Respuesta válida/incorrecta, expiración, edición y recuperación | Política, servicios y navegador aislado aprobados; bloqueos y recuperación con la misma cotización comprobados. |

El arnés reproducible de esta entrega ejecuta las pruebas, exporta los dos modos web, comprueba el gate real de cada bundle y ensaya la UI contra los servicios locales:

```sh
node scripts/passenger-workflow-verification/tests.mjs
node scripts/passenger-workflow-verification/export.mjs
node scripts/passenger-workflow-verification/verify-quote-gate.mjs
node scripts/passenger-workflow-verification/run.mjs
node scripts/passenger-workflow-verification/native-export.mjs
```

## Archivos modificados o añadidos

Inventario cotejado con los 44 archivos del commit de implementación y los 8 archivos del arnés, más este informe. Los resultados generados se guardan aparte y no forman parte del código de producción.

### Pasajero

- `artifacts/dame-pon-pasajero/app/(root)/find-ride.tsx`
- `artifacts/dame-pon-pasajero/app/(root)/confirm-ride.tsx`
- `artifacts/dame-pon-pasajero/app/(root)/book-ride.tsx`
- `artifacts/dame-pon-pasajero/components/PassengerHome.tsx`
- `artifacts/dame-pon-pasajero/components/PassengerPlannerEntry.tsx`
- `artifacts/dame-pon-pasajero/components/PassengerTripPlanner.tsx`
- `artifacts/dame-pon-pasajero/components/PassengerRideSheet.tsx`
- `artifacts/dame-pon-pasajero/components/PassengerRideSheet.native.tsx`
- `artifacts/dame-pon-pasajero/components/PassengerRideSheet.web.tsx`
- `artifacts/dame-pon-pasajero/components/Payment.tsx`
- `artifacts/dame-pon-pasajero/hooks/usePassengerHome.ts`
- `artifacts/dame-pon-pasajero/lib/passenger-trip-draft.ts`
- `artifacts/dame-pon-pasajero/store/passenger-trip-plan.ts`
- `artifacts/dame-pon-pasajero/scripts/passenger-trip-draft.test.mjs`
- `artifacts/dame-pon-pasajero/scripts/passenger-home-actor.test.mjs`
- `artifacts/dame-pon-pasajero/scripts/map-config.test.mjs`

### Conductor

- `artifacts/dame-pon-conductor/components/DriverHome.tsx`
- `artifacts/dame-pon-conductor/hooks/useDriverHome.ts`
- `artifacts/dame-pon-conductor/lib/driver-work-decision.ts`
- `artifacts/dame-pon-conductor/scripts/driver-work-decision.test.mjs`
- `artifacts/dame-pon-conductor/scripts/driver-work-hook.test.mjs`
- `artifacts/dame-pon-conductor/scripts/map-config.test.mjs`

### Compartidos

- `packages/shared/src/components/GoogleTextInput.tsx`
- `packages/shared/src/components/LiveRideMap.native.tsx`
- `packages/shared/src/hooks/useFareQuote.ts`
- `packages/shared/src/hooks/useRoadRoute.ts`
- `packages/shared/src/lib/passengerTripPlan.ts`
- `packages/shared/src/lib/driverWorkPreferences.ts`
- `packages/shared/src/lib/rideService.ts`
- `packages/shared/src/types/type.d.ts`
- `packages/shared/tests/address-input.test.mjs`
- `packages/shared/tests/driver-work-client.test.mjs`
- `packages/shared/tests/driver-work-database.test.mjs`
- `packages/shared/tests/fare-quote-recovery.test.mjs`
- `packages/shared/tests/fixtures/input-map-harness.mjs`
- `packages/shared/tests/native-road-map.test.mjs`
- `packages/shared/tests/passenger-trip-plan.test.mjs`
- `packages/shared/tests/passenger-trip-request.test.mjs`
- `packages/shared/tests/quote-client.test.mjs`
- `packages/shared/tests/quote-service.test.mjs`
- `packages/shared/tests/road-route-expiry.test.mjs`
- `packages/shared/tests/road-routing.test.mjs`

### Ensayo y documentación

- `scripts/passenger-workflow-verification/bootstrap.js`
- `scripts/passenger-workflow-verification/export.mjs`
- `scripts/passenger-workflow-verification/fixtures.mjs`
- `scripts/passenger-workflow-verification/native-export.mjs`
- `scripts/passenger-workflow-verification/run.mjs`
- `scripts/passenger-workflow-verification/server.mjs`
- `scripts/passenger-workflow-verification/tests.mjs`
- `scripts/passenger-workflow-verification/verify-quote-gate.mjs`
- `docs/driver-logistics-drafts/001_driver_work_preferences.sql`
- `docs/driver-logistics-drafts/README.md`
- `docs/passenger-driver-workflow.md`

Los resultados y capturas de ejecución se generan en `generated-artifacts/`; no son configuración de producción ni credenciales para la app.

## Incorporación a GitHub y Replit

| Elemento | Estado actual |
| --- | --- |
| Repositorio y base de trabajo | `DamePonpr/Dame-Pon`; el fetch actual confirmó `origin/main` en `101600c3eca8b621ab6820a79b76f3fcc3a402b0`, la misma base de esta rama. |
| Rama de trabajo | `feat/passenger-trip-planner-20261122`. |
| Commit de implementación | `cfbb8bb2a99de0cbad3574db8150ca31733ce158`, 44 archivos. |
| Commit del arnés y resultados | `d1baf5d5a5ea531472dc4e9ea49ad26b3c7b3707`; el cierre documental se añade después. |
| Rama enviada y Pull Request | Pendientes. La comprobación de acceso a GitHub devolvió HTTP 401. Se inició la autenticación oficial de `gh` por dispositivo y sigue pendiente de completar; no se incluyen códigos temporales en este informe. |
| Incorporado a `main` | No. |
| Incorporado al proyecto Replit | No. |

Una inspección de solo lectura de Replit del 1 de diciembre encontró su rama `main` en `54cea9eca2a125c8aca258522b8c0f7674259d1f`, con cinco commits locales por delante de su referencia `origin/main` almacenada. No contenía el nuevo planificador. Entre esos cambios hay configuración `.replit` con `exposeLocalhost = true` y puertos `18648` y `22701`; deben preservarse. La referencia almacenada en Replit no sustituye una comprobación nueva del remoto.

La integración debe hacerse mediante Git conservando ambos historiales: publicar esta rama, revisar su PR y luego integrar en Replit sin `reset --hard`, force-push ni reemplazar `.replit`. La entrega incluye `/workspace/Dame-Pon-workflow.patch` y `/workspace/Dame-Pon-workflow.bundle`, generados desde la cabeza final de la rama, con el arnés y este informe. El parche se comprueba mediante `git apply --check` sobre la base limpia en `/workspace/Dame-Pon-patch-check`, y el bundle conserva los commits y la referencia de la rama. Un enlace a una rama local no cuenta como rama enviada.

Para una integración revisable en Replit, primero se comprueba el estado del árbol y se conservan los cambios locales pendientes. Con el árbol limpio, se parte de su `main` actual, que contiene los cinco commits locales, y se crea una rama de integración. Una vez copiado el bundle final a Replit:

```sh
git status --short
git switch main
git switch -c integrate/passenger-trip-planner-20261201
git fetch /ruta/Dame-Pon-workflow.bundle feat/passenger-trip-planner-20261122
git merge --no-ff FETCH_HEAD
```

`/ruta/Dame-Pon-workflow.bundle` debe sustituirse por la ubicación del artefacto copiado. Cuando la rama esté publicada, el fetch equivalente será `git fetch origin feat/passenger-trip-planner-20261122`. El merge conserva los dos historiales; cualquier conflicto se resuelve manteniendo los cambios propios de Replit, incluida la exposición de puertos de `.replit`. Después se revisan el diff y las pruebas en esa rama. Estos pasos no actualizan `main`; su fusión queda pendiente de revisar la automatización de APK. El parche es una alternativa comprobada contra la base indicada, pero su aplicación directa sobre el `main` divergente de Replit necesita una nueva comprobación y no sustituye la integración de historiales.

El repositorio tiene una automatización existente de APK al recibir cambios en `main`. Debe revisarse antes de fusionar para respetar la instrucción de no publicar nuevas APK todavía. Subir una rama de trabajo no actualiza las APK instaladas ni sincroniza Replit por sí solo.

## Pendientes materiales

- Completar la autenticación a GitHub y publicar rama/PR, o incorporar el bundle entregado en una rama de integración; `main` y Replit siguen sin actualizarse.
- Probar el mapa GL, el panel, teclado y navegación en Android físico; no se publicará una APK durante esta entrega.
- Ensayar las nuevas RPC/RLS con JWT reales en staging autorizado antes de aplicar/activar la logística. El SQL sigue sin aplicar.
- Aprobar catálogo de limítrofes y límites municipales cuando se requiera exactitud administrativa.
- Guardar el método de pago por viaje y recuperar durablemente una intención tras terminar el proceso necesitan capacidades adicionales del contrato/persistencia.

No se ejecutaron migraciones remotas ni se activaron tarifas, cobros, despliegues o publicaciones de APK para este cambio. No se desactivó RLS ni se amplió el acceso a ubicaciones privadas de conductores.
