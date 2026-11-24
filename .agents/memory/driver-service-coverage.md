---
name: Driver-only service coverage
description: Product boundary for municipal, neighboring-municipality, and island-wide service coverage.
---

The choices “solo mi municipio”, “municipios limítrofes” and “toda la isla de Puerto Rico” are exclusively driver service-coverage settings. A passenger must never choose one when requesting a trip. Preserve the existing driver “Pueblo activo” and “Municipio base” settings.

**Why:** The user explicitly requires coverage to express what trips a driver is willing to accept, not to constrain a passenger’s origin or destination.

**How to apply:** Only expose a coverage mode in the driver app when authoritative backend dispatch rules and municipality-boundary data support it. Until then, do not imply that neighboring or island-wide coverage is operational; keep passenger origin/destination independent of driver coverage.
