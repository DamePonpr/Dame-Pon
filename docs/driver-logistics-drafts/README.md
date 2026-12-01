# Preferencias del conductor: borrador sin aplicar

`001_driver_work_preferences.sql` está fuera de `supabase/migrations`. No se ejecutó en remoto. La compuerta `driver_work_private.rollout.enabled` comienza en `false`; no se carga ningún catálogo de limítrofes. No cambia GPS, tarifas, pagos ni datos operativos al preparar el archivo.

El cliente consulta el contexto con su JWT y solo ofrece las nuevas acciones cuando el servidor indica `enabled=true`. La ausencia de RPC conserva el recorrido anterior; un error de red o autorización bloquea la aceptación hasta recuperar el contexto. Las RPC públicas son `SECURITY INVOKER`; las implementaciones privilegiadas están en un esquema privado, validan al conductor autenticado y aprobado, y no conceden acceso a tablas privadas.

Al aceptar se guarda una elección inmutable para ese viaje: regresar al municipio inicial de la jornada o quedarse en el municipio de destino. El primer viaje **iniciado** fija el origen de la jornada según `America/Puerto_Rico`; aceptar y cancelar sin iniciar no lo fija. Completar actualiza el municipio activo según la elección y no crea un viaje de regreso ni un cobro. Viajes que cruzan medianoche usan la jornada en que comenzaron.

La cobertura es independiente: municipio activo, inicial y limítrofes verificados, o toda la isla. Una política RLS restrictiva añade el filtro a las políticas existentes. Una guarda de aceptación cubre también la RPC legacy y las escrituras directas; las RPC de GPS, PIN, disponibilidad y unicidad existentes permanecen vigentes. Un catálogo debe representar el conjunto completo de vecinos del origen, citar fuente y revisión administrativa. No se calculan vecinos por distancia ni se cargan municipios ficticios.

La cobertura persiste entre días. Si queda seleccionada en limítrofes, al comenzar otra jornada se debe cambiar a municipio activo o isla para iniciar el primer viaje y establecer el nuevo origen. Sin origen de jornada o catálogo revisado, limítrofes falla cerrado.

La clasificación de origen/destino heredada utiliza el centro municipal más cercano. Este borrador no sustituye ese clasificador por polígonos aprobados; antes de exigir exactitud territorial operativa se necesita revisar ese componente y su catálogo.

Antes de activar: revisar dependencias y firma de `openride_trip_result`, RPC existentes, triggers y políticas sobre una copia de staging autorizada; ejecutar las pruebas locales y de integración con JWT reales; verificar fuente, revisión y completitud de cada catálogo; comprobar concurrencia, cambio de fecha, regreso y permanencia. Aplicar el borrador y cambiar la compuerta requieren autorización separada del despliegue de fuente. No se incluyeron migraciones automáticas ni activación desde la app.

Rollback operativo: establecer `enabled=false` mediante acceso administrativo autorizado. No borrar la fila de configuración, tablas, funciones ni triggers. La ausencia de configuración falla cerrada. Apagar la compuerta conserva jornadas y decisiones, no revierte municipios ya actualizados y no aplica elecciones al completar mientras está apagada; debe comunicarse a los pilotos antes de la reversión. Eliminar el esquema requiere un plan posterior por sus dependencias de políticas y triggers.

Pruebas reproducibles: `node --test --test-isolation=none packages/shared/tests/driver-work-database.test.mjs`, con `initdb`, `pg_ctl` y `psql` locales en `PATH`. El test crea una base desechable sin TCP, usa RPC históricas y guardas GPS reales del repositorio y no lee credenciales ni URLs de Supabase. Su ejecución local no acredita compatibilidad con un staging desplegado.
