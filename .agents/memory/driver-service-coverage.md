---
name: Driver-only service coverage
description: Product boundary for municipal, neighboring-municipality, and island-wide service coverage.
---

The choices “solo mi municipio”, “municipios limítrofes” and “toda la isla de Puerto Rico” are exclusively driver service-coverage settings. A passenger must never choose one when requesting a trip. Preserve the existing driver “Pueblo activo” and “Municipio base” settings.

**Why:** The user explicitly requires coverage to express what trips a driver is willing to accept, not to constrain a passenger’s origin or destination.

**How to apply:** Anchor a driver's mode to `Pueblo activo` and require both pickup and destination to fall within that mode. Derive neighbors from versioned official shared-boundary data, never centroid distance; fail closed and keep choices inactive until backend enforcement and complete geography are enabled. Keep passenger origin/destination independent of driver coverage.
