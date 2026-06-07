# Database — mars-air-quility

> Source of truth for all schema. If a doc elsewhere contradicts this file,
> trust this file and submit a PR fixing the other doc.

[Back to main README](../readme.md)

---

## Overview

The project uses **two SQLite databases**:

| Database | Location | Purpose |
|---|---|---|
| Main MLSS DB | `data/sensor_data.db` (configurable via `MLSS_DB_FILE`) | Air quality sensor data, grow unit fleet state, settings, inferences, incidents |
| Grow unit buffer | `/var/lib/mlss-grow/buffer.sqlite` (per-unit, on each Pi Zero) | Telemetry/events buffered locally when MLSS is unreachable |

Both use SQLite's WAL journal mode for concurrent read+write durability.
The main DB is created/migrated by [`database/init_db.py`](../database/init_db.py)
which calls [`database/grow_schema.py::create_grow_schema`](../database/grow_schema.py)
for all `grow_*` tables. The grow buffer is created/managed by
[`grow_unit/src/mlss_grow/buffer.py`](../grow_unit/src/mlss_grow/buffer.py).

---

## Schema policy

- **Idempotent CREATE.** All table creation uses `CREATE TABLE IF NOT EXISTS`
  so fresh installs and re-running `init_db.py` on an existing DB use the
  same code path. `_seed_*` helpers gate inserts on `SELECT COUNT(*)` so
  seed data is added once and never duplicated.
- **Additive migrations only.** New columns are added via `ALTER TABLE
  ADD COLUMN`. The air-quality side uses a `try/except: pass` loop in
  `init_db.py`; the grow side has its own PRAGMA-guarded helper
  [`_add_column_if_missing(cur, table, col_def)`](../database/grow_schema.py)
  that consults `PRAGMA table_info` before issuing the ALTER. The
  helper exists because it co-locates the migration with the
  `CREATE TABLE` for the same table (so future reviewers see the
  canonical column list and the on-existing-DB migration in one place)
  and because the PRAGMA lookup reports *why* the ALTER was skipped
  rather than swallowing any failure. Never drop a column without a
  deprecation cycle (one release where the column is unread in code,
  then a `DROP COLUMN` migration in the following release). The
  existing drops (`grow_units.last_known_state_json`,
  `grow_units.light_phase_override_json`, `incidents.signature`,
  `inferences.evidence`) followed exactly that pattern — see
  [JSON_STORAGE_AUDIT.md](JSON_STORAGE_AUDIT.md).
- **CHECK constraints are best-effort.** SQLite cannot add a `CHECK`
  constraint via `ALTER TABLE`, so freshly-created tables get the full
  constraint set but existing tables that gain a column via migration
  do not. Pydantic at the WS/HTTP boundary is the primary enforcement
  layer; the column simply receives the validated string.
- **Indexes are explicit.** Every `(unit_id, timestamp_utc DESC)` query
  pattern has a matching index; same for `(unit_id, channel)` lookups.
  Indexes use `CREATE INDEX IF NOT EXISTS` so they're idempotent too.

---

## Main MLSS database

`data/sensor_data.db` — single file, WAL mode, ~25 tables. The path is
controlled by `MLSS_DB_FILE` (env var, default `data/sensor_data.db`).

### Air quality tables

Defined in [`database/init_db.py`](../database/init_db.py). The big-picture
ER diagram lives in the main [`readme.md`](../readme.md#database-design); this
section is a one-line-per-table summary.

| Table | Purpose | Retention |
|---|---|---|
| `sensor_data` | One row per polling cycle. Channels: temp, humidity, eco2, tvoc, pm1.0, pm2.5, pm10, gas_co, gas_no2, gas_nh3, fan_power_w, vpd_kpa. Annotatable. | Indefinite. |
| `fan_settings` | Single-row snapshot of fan auto-mode thresholds. | Permanent config. |
| `app_settings` | Key/value store for misc settings (location, energy rate, grow defaults, enrollment-key hash). Never holds runtime-mutable structured state — keep it scalar. | Permanent config. |
| `weather_log` | One row per hourly Open-Meteo fetch. | Auto-purged after 7 days. |
| `inferences` | Detector output rows. The 5 read-consistently fields (`evidence_attribution_*`, `evidence_runner_up_*`, `evidence_detection_method`) are typed columns; the rest lives in the `evidence_extras` JSON blob — see [JSON storage](#json-storage). | Indefinite. |
| `inference_thresholds` | Per-key default + optional user override. | Permanent config. |
| `event_tags` | User-applied source labels on inferences. | Indefinite. |
| `users` | Authorised GitHub users + roles (admin/controller/viewer). | Soft-delete via `is_active=0`. |
| `login_log` | Append-only login audit. | Indefinite. |
| `incidents` | Sessionised inference clusters (30-min silence gap). The 32-float similarity vector lives in the typed `incident_signature_features (incident_id, feature_idx, value)` sub-table — see [JSON storage](#json-storage). | Follows `inferences`. |
| `incident_alerts` | M:N inferences ↔ incidents with `is_primary` flag. | Rebuilt on regroup. |
| `alert_signal_deps` | Per-sensor Pearson r + lag for each alert. | Rebuilt on regroup. |
| `incident_splits` | Operator markers that veto a merge. | Indefinite, manual. |
| `hot_tier` | 1-second-resolution rolling buffer (~2 h). | Auto-trimmed by row count. |

### Plant Grow Unit tables

Defined in [`database/grow_schema.py`](../database/grow_schema.py). Created
in the same transaction as the air-quality schema by `create_db()`'s call
to `create_grow_schema(cur)`.

```mermaid
erDiagram
    grow_units ||--o{ grow_telemetry : "has many"
    grow_units ||--o{ grow_watering_events : "has many"
    grow_units ||--o{ grow_photos : "has many"
    grow_units ||--o{ grow_unit_capabilities : "has"
    grow_units ||--o{ grow_light_windows : "has"
    grow_units ||--o{ grow_errors : "may have"
    grow_units ||--o{ grow_journal_entries : "operator notes"
    grow_units ||--o{ grow_timelapse_jobs : "render queue"
    grow_telemetry ||--o| grow_photos : "joined via telemetry_id"
    grow_plant_profiles ||--o{ grow_units : "tunables + happiness thresholds"
    grow_medium_defaults ||--o{ grow_units : "calibration defaults"

    grow_units {
        int id PK
        string hardware_serial UK
        string label
        string current_phase
        string firmware_version
        json overrides
    }
    grow_telemetry {
        int id PK
        int unit_id FK
        datetime timestamp_utc
        int soil_moisture_raw
        real soil_moisture_pct
        real soil_temp_c
    }
    grow_plant_profiles {
        int id PK
        string plant_type
        string phase
        real target_moisture_pct
        real soil_temp_ideal_min_c
        real soil_temp_ideal_max_c
        real soil_moisture_ideal_min_pct
        real soil_moisture_ideal_max_pct
    }
    grow_unit_capabilities {
        int unit_id PK_FK
        string channel PK
        string health
        datetime last_seen_at
    }
    grow_errors {
        int id PK
        int unit_id FK
        string severity
        string kind
        string message
        datetime resolved_at
        datetime snoozed_until
    }
    grow_journal_entries {
        int id PK
        int unit_id FK
        datetime timestamp_utc
        string author
        text body
    }
    grow_timelapse_jobs {
        int id PK
        int unit_id FK
        string status
        string output_path
        int fps
    }
```

`ON DELETE CASCADE` is set on every `unit_id` foreign key so removing a
unit (`DELETE FROM grow_units WHERE id=<n>`) is a single statement that
cleans up all related rows. The
`grow_telemetry → grow_photos` join via `telemetry_id` is the ML
training key — see
[ARCHITECTURE.md → Image storage](PLANT_GROW_UNIT_ARCHITECTURE.md#image-storage--ml-join-key).

#### `grow_units` — one row per enrolled Pi

Per-unit identity, current phase, plant + medium type, calibration
points, and per-unit override columns for every PID/light/buffer
tunable. The full cascade for tunable lookups is:

```
grow_units.<field>_override
  → grow_plant_profiles.<field>          (resolved per (plant_type, phase))
    → app_settings.grow_default_<field>  (household default)
      → built-in firmware default
```

Notable runtime-mutable columns (updated by handlers, not migrations):

- `current_phase` — set by user (UI) or `image_classifier` (future Phase 4)
- `phase_set_by`, `phase_set_at` — provenance for the current phase
- `last_seen_at` — touched by every WS keepalive
- `last_telemetry_at` — touched by every telemetry frame
- `bearer_token_hash` — argon2 hash, rotated on re-enrolment of a known
  `hardware_serial`

Index: `idx_grow_units_active(is_active, last_seen_at DESC)` — drives
the dashboard list-active-units query.

#### `grow_unit_capabilities` — channel-by-channel hardware inventory

PRIMARY KEY `(unit_id, channel)`. One row per
sensor/actuator the unit detected at boot. Runtime-mutable columns:

- `health` — `connected | untested | unresponsive | no_hardware`. Driven
  by [`mlss_monitor/grow/health_watchdog.py`](../mlss_monitor/grow/health_watchdog.py)
  and the WS handler in [`mlss_monitor/grow/handlers.py`](../mlss_monitor/grow/handlers.py).
  Promoted from JSON to a typed column in Phase 2 C1 — see
  [JSON_STORAGE_AUDIT.md](JSON_STORAGE_AUDIT.md#already-cleaned-phase-2-c1-batch).
- `last_seen_at` — most recent evidence the channel is alive (telemetry
  for sensors, watering_event/light_state=1 telemetry for actuators).

The CHECK constraint on `health` applies on freshly-created tables only;
existing tables migrated in via `ALTER TABLE` get the column without the
constraint, with pydantic at the WS boundary as the enforcement layer.

Index: `idx_grow_caps_unit_health(unit_id, health)` — drives the
"any unhealthy capability?" badge on the dashboard cards.

The `details_json` column carries legitimately heterogeneous
metadata per channel (e.g. I2C address, calibration coefficients).
The firmware `service.py::_build_capabilities` populates it with
`{"i2c_address": "0x36"}` for the seesaw soil sensor; other drivers
that have a stable address can do the same. NULL when there's nothing
driver-specific worth surfacing.

There is **no `CHECK` constraint on `channel`** at the DB level —
SQLite's ALTER limitations made it inconvenient to add one in-place.
The `Channel` pydantic enum at the WS boundary
(`contracts/src/mlss_contracts/enums.py`) is the enforcement layer:
any string the firmware sends that isn't in the enum is rejected
before `handle_capabilities` runs. Worth a `CHECK(channel IN (...))`
on the next table-recreate migration for defence-in-depth.

#### `grow_telemetry` — wide time-series table

One row per 30-second safety-loop tick (configurable). Columns:
`soil_moisture_raw` (NOT NULL), `soil_moisture_pct`, `light_state`
(NOT NULL), `pump_state` (NOT NULL), `soil_temp_c`, `ambient_lux`,
`air_temp_c`, `air_humidity_pct`, `reservoir_level_pct`. NULL means the
sensor is not present on that unit — adding a new channel is one
`ALTER TABLE ADD COLUMN` plus a frame field.

Index: `idx_grow_telemetry_unit_time(unit_id, timestamp_utc DESC)` —
drives the History tab range queries and the photo→telemetry join.

#### `grow_watering_events` — pump pulse audit trail

One row per pump activation. `trigger ∈ {pid, manual, identify_test}`.
Records the PID decision components (`pid_p_term`, `pid_i_term`,
`pid_d_term`, `pid_error`) for diagnostics.

`soil_pct_after_5min` was specced to be back-filled 5 minutes after
each pulse by joining against `grow_telemetry`. **The back-fill job
was never written**, so this column is NULL for every row today.
Reserved for the future ML training pipeline (Phase 5).
The `'identify_test'` trigger value is also reserved — currently no
firmware path emits it.

Index: `idx_grow_watering_unit_time(unit_id, timestamp_utc DESC)`.

#### `grow_photos` — image metadata + ML training join key

One row per JPEG written under `MLSS_GROW_IMAGES_DIR`. The `file_path`
is **relative** so the storage disk can be swapped with `rsync` + an
env var change. UNIQUE constraint `(unit_id, taken_at)` makes ingest
idempotent.

`telemetry_id` is the foreign key into `grow_telemetry` for the closest
reading within ±60s of capture — set at ingest time by the WS listener
([`mlss_monitor/grow/photo_storage.py`](../mlss_monitor/grow/photo_storage.py)).
ML training queries become a simple JOIN, no fuzzy time-window matching
at training time. See [PLANT_GROW_UNIT_ARCHITECTURE.md](PLANT_GROW_UNIT_ARCHITECTURE.md#image-storage--ml-join-key).

`classified_phase` / `classifier_confidence` / `classified_at` are
reserved for the future image classifier (Phase 5 in the current
roadmap — Phase 4 is polish, Phase 5 is smarts). NULL for all rows
today; no producer or consumer in shipped code.

`white_balance` is similarly reserved — the column is in the schema
and the WS handler harvests it from the JPEG metadata header, but
`mlss_grow.camera::Camera.capture` never produces a `white_balance`
key, so it's always NULL. Drop in a future migration if the decision
settles on "we never need this", or wire it up from picamera2's
`ColourGains` metadata if we do.

Indexes:
- `idx_grow_photos_unit_time(unit_id, taken_at DESC)` — History tab timelapse
- `idx_grow_photos_telemetry(telemetry_id)` — ML join

#### `grow_plant_profiles` — shipped + custom defaults per (plant_type, phase)

UNIQUE `(plant_type, phase)`. `is_shipped=1` rows are seeded at
DB creation (see `_SHIPPED_PROFILES` in `grow_schema.py`); custom
profiles get `is_shipped=0` and are editable in the Settings → Grow
plant profile editor.

Each row holds:

- **PID tunables**: `target_moisture_pct`, `deadband_pct`, `kp/ki/kd`,
  `min_pulse_s/max_pulse_s`, `soak_window_min`. The cascade above
  resolves these to firmware-ready numbers before sending to the unit.
- **Light**: `default_light_hours` — the fallback when no
  `grow_light_windows` row exists for the unit's current phase.
- **Plant-happiness thresholds** (added by commit `80f2a3d`; backfilled
  on existing DBs via `_add_column_if_missing`): four ladder thresholds
  for `soil_temp_c` (`soil_temp_critical_min_c`,
  `soil_temp_ideal_min_c`, `soil_temp_ideal_max_c`,
  `soil_temp_critical_max_c`) and four for `soil_moisture_pct`
  (`soil_moisture_critical_min_pct`, `soil_moisture_ideal_min_pct`,
  `soil_moisture_ideal_max_pct`, `soil_moisture_critical_max_pct`).
  Each dimension carves the value space into five zones (critical_low /
  tolerated_low / ideal / tolerated_high / critical_high) that the
  per-unit GET surfaces as a `happiness` block, which the dashboard
  renders as a coloured stat tile per dimension. All eight columns are
  nullable; a NULL threshold for a dimension means "no happiness signal
  for that dimension on this plant + phase" and the API falls through
  to the existing variant-based colouring. The shipped seed covers 35
  rows (7 plant types × 5 phases — `chili`, `pepper`, `tomato`, `basil`,
  `lettuce`, `microgreens`, `generic` × `seedling`, `vegetative`,
  `flowering`, `fruiting`, `dormant`) populated from horticultural
  references; see `THRESHOLD_SEEDS` in
  [`database/grow_schema.py`](../database/grow_schema.py).

#### `grow_light_windows` — per-(unit, phase) light schedule overrides

Multiple rows per (unit, phase) define the union of "light on" windows
in `HH:MM` local time. `sort_order` is the row's display order in the
Configure tab editor. NULL = use the phase's default from
`grow_plant_profiles.default_light_hours`.

Index: `idx_glw_unit_phase(unit_id, phase)`.

#### `grow_medium_defaults` — calibration constants per medium type

PRIMARY KEY `medium_type ∈ {soil, coco, rockwool, custom}`. Holds
ship-defaults for `dry_raw` / `wet_raw` Seesaw values per medium —
seeded once at DB creation. A unit's per-row `soil_dry_raw` /
`soil_wet_raw` overrides these when calibration is run via the Configure
tab.

#### `grow_errors` — operational error log with audit trail

One row per error/warning the firmware or server emits about a unit:
sensor unresponsive, buffer eviction, safety override fired, watering
cap hit, etc. `kind` is a free-form string (see `mlss_contracts/enums.py`
for the well-known set); `details_json` is **legitimately heterogeneous**
per error kind — see [JSON storage](#json-storage). `subject_sensor`
is populated for `sensor_*` kinds, NULL otherwise. `resolved_at` is
NULL until the operator (or auto-recovery in handlers.py) marks the
error fixed.

Indexes:
- `idx_grow_errors_unit_time(unit_id, timestamp_utc DESC)` — error feed
- `idx_grow_errors_unresolved(resolved_at) WHERE resolved_at IS NULL` —
  partial index, fast "unresolved badge count" query
- `idx_grow_errors_recovery(unit_id, kind, subject_sensor, resolved_at)` —
  drives the auto-recovery probe in handlers

The `snoozed_until` column is the muted-until timestamp for the Phase 3
snooze flow; NULL when not snoozed. Rows where `snoozed_until > now()`
render muted in the `/grow/errors` page but are NOT filtered out
server-side (admins can still un-snooze them).

#### `grow_journal_entries` — operator notes pinned to a timestamp on a unit

Phase 4 #7. Surfaces as markers on the moisture chart and the
photo-timelapse scrubber so an operator can write "started blooming
nutrients today" against the moment it happened. Columns: `unit_id`
(FK), `timestamp_utc` (the moment the entry pertains to), `author`
(`session["user"]` of the writer), `body` (free-form, markdown not
rendered), `created_at`, `updated_at` (NULL until first edit).

RBAC: viewer reads, controller + admin write; only the original author
or an admin can edit/delete a given entry (enforced in the route layer,
not the schema). `ON DELETE CASCADE` on `unit_id` cleans entries up
with the unit.

Index: `idx_grow_journal_unit_time(unit_id, timestamp_utc DESC)`.

#### `grow_timelapse_jobs` — time-lapse render job queue

Phase 4 #8. An operator picks a range + framerate via the History tab;
the row enters the `queued` state and a background worker
(`mlss_monitor.grow.timelapse_jobs`) picks it up, calls `ffmpeg` against
the unit's `grow_photos` in date order, drops an MP4 under
`data/timelapses/<unit>/<job_id>.mp4`, and flips status to `complete`
(or `failed` with an `error_message`). No Celery/RQ — the in-process
daemon thread polls every 30 s for v1.

`status ∈ {queued, running, complete, failed}`. `output_path` is
relative to `data/timelapses/`. `error_message` is populated on
failure (and on creation if `ffmpeg` isn't installed — see
[Bugs_Improvements_and_Roadmap.md](Bugs_Improvements_and_Roadmap.md)
for the install path).

Indexes:
- `idx_grow_timelapse_status(status, requested_at)` — worker pickup
- `idx_grow_timelapse_unit(unit_id, requested_at DESC)` — per-unit listing

### Effector tables

Defined in [`database/effectors_schema.py`](../database/effectors_schema.py).
These tables were introduced with the Topology / Dynamic Effector Config
feature and store smart-plug configuration and canvas layout.

| Table | Purpose | Retention |
|---|---|---|
| `smart_plugs` | One row per managed smart plug (Kasa or Tasmota). Holds the full device config: label, type, scope, host, protocol, enabled flag, auto-mode flag, rules JSON, current state. The **canonical source of truth** for effector configuration. | Permanent config. Rows survive service restarts. |
| `node_layout` | Persisted canvas positions `(x, y)` for hub, grow-unit, and effector nodes in the topology UI. | Permanent config. Cleared by "Reset layout". |

#### Runtime registry (`mlss_monitor/effectors/runtime.py`)

The `smart_plugs` table is the canonical source of truth for effector
configuration. A runtime registry module in `mlss_monitor/effectors/runtime.py`
holds the live `KasaSmartPlug` handles keyed by row id; every API mutation
(POST/PATCH/DELETE/reconnect on `/api/effectors`) updates both the DB row
AND the runtime registry in the same handler, so the evaluator sees the
new state on its next tick without a service restart.

The legacy `state.smart_plugs` dict is kept as a read-only mirror for
backwards-compatibility with code that hasn't migrated to
`runtime.get_handle()`. New code should always go through the runtime
module.

The `MLSS_FAN_KASA_SMART_PLUG_IP` environment variable is one-time
bootstrap only: it seeds the first hub fan row on a brand-new install,
then is ignored on subsequent boots. Operators manage fans through the
topology UI's Edit / Reconnect / Enable / Delete controls (or directly via
`PATCH /api/effectors/<id>`).

SSE lifecycle events published by the API:

| Event | Trigger |
|---|---|
| `device_created` | `POST /api/effectors` succeeds |
| `device_updated` | `PATCH /api/effectors/<id>` succeeds (non-enable-toggle fields) |
| `device_status_changed` | `PATCH /api/effectors/<id>` toggles `is_enabled` |
| `device_deleted` | `DELETE /api/effectors/<id>` succeeds |

### JSON storage

Three columns intentionally store JSON in TEXT. Each is justified — see
the full audit and roadmap in
[JSON_STORAGE_AUDIT.md](JSON_STORAGE_AUDIT.md).

| Column | Why JSON | Status |
|---|---|---|
| `grow_errors.details_json` | Genuinely heterogeneous per `kind` (sensor address, threshold values, eviction counts, …); written-once-read-as-blob | Legitimate |
| `grow_unit_capabilities.details_json` | Reserved for future per-channel heterogeneous metadata; currently unused | Legitimate (reserved) |
| `inferences.evidence_extras` | Heterogeneous per `event_type` (whatever isn't in the typed `evidence_*` columns) | Legitimate (residual after promotion) |

`grow_unit_capabilities.health`, `grow_units.last_known_state_json`,
and `grow_units.light_phase_override_json` were **dropped** in Phase 2
C1 and replaced by typed columns / the `grow_light_windows` table.
`incidents.signature` and `inferences.evidence` followed the same
deprecation cycle and were dropped after the historic-data back-fill
completed (commits `9c745fe`, `85ce40e`, `d0a1d07`, `f85b783`) — the
typed `incident_signature_features` sub-table and typed `evidence_*`
columns + `evidence_extras` blob are now the single source of truth.
**Both columns no longer exist in the schema** — any code path or
external tool that previously read them must use the typed
representation instead.

### Deprecation cycle policy

When a column is to be retired:

1. Stop writing it. Add the typed replacement and write to both for
   one release (the "shadow write" phase).
2. Migrate historic rows in a one-shot back-fill commit
   (`d0a1d07`-style — runs at startup, idempotent).
3. Stop reading the legacy column; readers go via the typed
   representation only.
4. In the next release, `DROP COLUMN` (`f85b783`-style).

This is the same pattern applied to `grow_units.last_known_state_json`,
`grow_units.light_phase_override_json`, `incidents.signature`, and
`inferences.evidence`.

### Backup outbox tables

Defined in [`database/backup_schema.py`](../database/backup_schema.py)
and created at startup by `init_db.py`. Four tables that exist
alongside the air-quality + grow tables in the same `sensor_data.db`,
co-located so the `@tee_to_outbox` decorator in
[`mlss_monitor/backup/outbox.py`](../mlss_monitor/backup/outbox.py) can
enqueue a pointer in the same transaction that writes the live row —
the backup state literally cannot lag the live system.

Pointer-table design: these tables hold `(table_name, pk)` references,
not row copies. At ship-time the worker re-reads the live table by PK
and writes the current state to Postgres, so multiple updates to the
same row collapse into one ship. Photos and time-lapse MP4s are
referenced by `(source_path, target_key, sha256)` and uploaded
byte-for-byte to S3.

> Status (this branch): the schema, helpers, decorator, lint guard,
> and worker are in place. The worker isn't wired into `app.py` yet
> (Phase 8). Until then the tables fill up on every write but never
> drain — which is harmless other than the disk cost (pointer rows
> only, ~50 bytes each; blobs are referenced not copied).

#### `outbox_changes` — row pointers to ship to Postgres

UNIQUE `(table_name, pk)` — re-enqueueing the same row coalesces:
`first_seen_at` is preserved, `last_change_at` is bumped. The shipper
batches by `id ASC`, reads live state per PK, and `DELETE`s the pointer
after Postgres ACKs the UPSERT.

| Column | Type | Note |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | Drains in monotonic insert order |
| `table_name` | TEXT NOT NULL | One of the replicated tables (see backup spec) |
| `pk` | TEXT NOT NULL | Stringified primary key — composite PKs are JSON-encoded |
| `first_seen_at` | DATETIME NOT NULL | Set on first enqueue, never updated |
| `last_change_at` | DATETIME NOT NULL | Bumped on every re-enqueue |
| `ship_attempts` | INTEGER NOT NULL DEFAULT 0 | Incremented on each failed ship |

#### `outbox_blobs` — file pointers to ship to S3

UNIQUE `(target_key)` — the S3 bucket+key is the canonical identity, so
re-enqueueing the same key is silently dropped (`INSERT OR IGNORE`).
Two physical paths that produce the same S3 key would conflict on
upload anyway.

| Column | Type | Note |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | Drains in monotonic insert order |
| `kind` | TEXT NOT NULL | `photo` / `timelapse` etc. — routes to a bucket suffix |
| `source_path` | TEXT NOT NULL | Local path the worker reads from |
| `target_key` | TEXT NOT NULL | S3 key (object name within its bucket) |
| `sha256` | TEXT NOT NULL | Verified after upload via HEAD |
| `first_seen_at` | DATETIME NOT NULL | Set on first enqueue |
| `ship_attempts` | INTEGER NOT NULL DEFAULT 0 | Incremented on each failed ship |

#### `outbox_delete_scope` — strict-mirror wipe markers

Some tables (`incidents`, `incident_alerts`,
`incident_signature_features`, `grow_light_windows`,
`grow_unit_capabilities`) are rebuilt wholesale by their owning code
path — e.g. `incident_grouper.regroup_all()` deletes every row and
re-inserts. UPSERT-on-PK can't replicate "rows that used to exist on
the replica but don't any more" so the regroup path enqueues a
`scope_json` marker (the SQL WHERE clause the wipe used). At ship-time
the worker translates that into a Postgres `DELETE` on the same scope
before the per-row UPSERTs land.

| Column | Type | Note |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | Drains in monotonic order |
| `table_name` | TEXT NOT NULL | The wipe-target table |
| `scope_json` | TEXT NOT NULL | JSON-encoded WHERE-clause args (e.g. `{"unit_id": 3}`) |
| `first_seen_at` | DATETIME NOT NULL | Set on first enqueue |
| `ship_attempts` | INTEGER NOT NULL DEFAULT 0 | Incremented on each failed ship |

#### `bootstrap_progress` — historical-data scan checkpoints

PRIMARY KEY `(pipeline, scope)`. Reserved for the future Phase 5
historical-data scan that walks every existing row and enqueues a
pointer so a clean Postgres can be back-filled from the live DB. The
table exists now so the schema is stable on first deployment; no
producer or consumer in shipped code on this branch.

| Column | Type | Note |
|---|---|---|
| `pipeline` | TEXT NOT NULL (PK) | `db` or `files` |
| `scope` | TEXT NOT NULL (PK) | Table name or blob-kind subset |
| `last_pk` | TEXT | Cursor for resume |
| `total_rows` | INTEGER | Optional progress target |
| `started_at` | DATETIME NOT NULL | First scan attempt |
| `completed_at` | DATETIME | NULL until the scan finishes |

---

## Grow unit buffer database

`/var/lib/mlss-grow/buffer.sqlite` — created and managed by
[`grow_unit/src/mlss_grow/buffer.py`](../grow_unit/src/mlss_grow/buffer.py)
on the Pi Zero, mode 0750 owned by the `mlss-grow` user. WAL mode.
**One table** — deliberately tiny.

### Schema

```sql
CREATE TABLE buffer (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  msg_type      TEXT NOT NULL,
  body          TEXT NOT NULL,
  timestamp_utc DATETIME NOT NULL
)
```

Each row holds a single text WS frame the firmware tried to send while
the link was down: telemetry, event, ack, or capabilities. Photos are
**not held in this table** — they're saved as JPEGs with sidecar JSON
metadata under `/var/lib/mlss-grow/photos/` (commit `7b24c15`) and
uploaded oldest-first on reconnect, with their own 1 GB byte cap +
7-day age prune so the SD card isn't filled by a long outage.

### Housekeeping

Three layers of bound, in priority order:

1. **Per-row delete on send** during replay. The client peeks each row,
   sends it, and only deletes after the send acks. A mid-replay
   disconnect leaves the un-sent tail in place for the next attempt.
2. **Time-based prune on every reconnect**, driven by
   `grow_units.buffer_retention_days` (per-unit override) →
   `app_settings.grow_default_buffer_retention_days` (default 7) →
   firmware fallback (`_DEFAULT_BUFFER_RETENTION_DAYS=7`). Implemented
   in `LocalBuffer.prune(retention_days)`, called by the WS client
   from `_on_reconnect`.
3. **Hard size caps inside `LocalBuffer.append()`**, applied
   unconditionally even when prune never gets to run (misconfigured
   server URL, MLSS permanently down, cert pinning failure):
   - `_DEFAULT_MAX_ROWS = 100_000`
   - `_DEFAULT_MAX_BYTES = 50 * 1024 * 1024` (50 MB)
   - FIFO eviction — oldest rows dropped first (newer telemetry has
     more diagnostic value than week-old already-stale data)
   - Byte-cap is only checked every 100 inserts (the
     `SUM(LENGTH(body))` scan is O(rows))

### Eviction event

When the size caps fire, `LocalBuffer` invokes its
`on_eviction(reason, evicted_count)` callback. The WS client wires that
callback to emit a `buffer_eviction` event into `grow_errors` so the
operator sees "this unit dropped N rows because the server was
unreachable too long" rather than letting telemetry silently disappear.

The callback runs inside the buffer commit flow — exceptions raised by
the callback are caught and swallowed, so a buggy callback can never
break the buffer.

---

## CSRF defence layer (commit `3557537`)

Mutating endpoints on the MLSS server (POST / PUT / PATCH / DELETE)
have two complementary CSRF defences:

1. **`SameSite=Lax` on the session cookie.** Browsers refuse to send
   the auth cookie on cross-origin requests, so a third-party page
   can't ride the operator's session to fire e.g. a malicious
   `POST /api/grow/enroll`. Set in
   `mlss_monitor/auth/session.py` at session creation.
2. **Origin / Referer header check** on every mutating request,
   inside `mlss_monitor/auth/csrf.py::require_same_origin`. Rejects
   anything where neither header is present or the origin doesn't
   match the server's own host. Belt-and-braces against older
   browsers / clients that don't honour `SameSite=Lax`.

Static GETs and the WS upgrade path are exempt — the WS upgrade
authenticates via `Authorization: Bearer <token>`, not the session
cookie, so SameSite is irrelevant there.

This is a server-wide defence; it applies equally to the air-quality
endpoints and to the grow endpoints. There's no DB column behind it —
it's a request-time check.

---

## Notifications (MLSS Mobile)

The MLSS Mobile feature adds three schema additions for per-user push
notifications: four columns on `users` for severity floors,
`push_subscriptions` for per-device Web Push endpoints, and
`notification_history` for the in-app inbox at `/notifications`. All
three live in the main DB (`data/sensor_data.db`) and are created /
migrated by [`database/init_db.py`](../database/init_db.py).

#### `users` table additions — per-user notification preferences

Four `ALTER TABLE ADD COLUMN` migrations added by the MLSS Mobile
branch. Each holds the **severity floor** for one category — the
lowest severity that will trigger a push for this user. Valid values:
`off` (never notify), `info` (every event), `warning` (warning +
critical — the default), `critical` (critical only).

| Column | Default | Category |
|---|---|---|
| `notify_air_quality` | `warning` | TVOC / eCO2 / PM / gas inferences |
| `notify_grow_units` | `warning` | Grow-unit `grow_errors` rows |
| `notify_system_health` | `warning` | Sensor offline, plug unreachable, disk full |
| `notify_backup_pipeline` | `warning` | Backup worker failures / disabled / backoff |

SQLite cannot add a `CHECK` constraint via `ALTER TABLE`, so values are
validated at the API layer
([`mlss_monitor/routes/api_notifications.py`](../mlss_monitor/routes/api_notifications.py)).
The dispatcher (`mlss_monitor/notifications/dispatcher.py`) compares
event severity against the user's floor for the event's category
before queueing a push.

#### `push_subscriptions` — per-device Web Push endpoints

One row per (user, device) subscription. `endpoint` is the unique URL
the browser's Push API returns (Apple, FCM, or another push service);
the UNIQUE constraint prevents duplicates when the same device
re-subscribes. `p256dh` + `auth` are the per-subscription encryption
keys used by `pywebpush` to encrypt the payload end-to-end (RFC 8291).

| Column | Type | Note |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `user_id` | INTEGER NOT NULL FK | `ON DELETE CASCADE` — removing a user drops all their subs |
| `endpoint` | TEXT NOT NULL UNIQUE | Push-service URL returned by the browser |
| `p256dh` | TEXT NOT NULL | base64url EC P-256 public key |
| `auth` | TEXT NOT NULL | base64url auth secret |
| `device_label` | TEXT | Optional human label set in the Notifications card UI |
| `created_at` | DATETIME NOT NULL | Set at subscribe time |
| `last_used_at` | DATETIME | NULL until the dispatcher first delivers a push |

Index: `idx_push_sub_user(user_id)` — drives the per-user fan-out
query in the dispatcher.

When a push service replies `410 Gone` (the subscription has been
invalidated client-side), the dispatcher deletes the row
automatically — no operator action needed for the usual "user
reinstalled iOS" / "endpoint expired" case.

#### `notification_history` — in-app inbox + delivery audit

One row per (user, coalesce-window). The dispatcher coalesces events
in a **60-second window** per (user_id, category, severity): the first
event inserts a row + pushes; subsequent events in the window update
`event_count` (and the displayed title becomes `"3× ..."`) but do
**not** generate a second push to the same device. This is the
durable record — iOS expires lockscreen notifications after a few
days, so the `/notifications` page reads from this table.

| Column | Type | Note |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `user_id` | INTEGER NOT NULL FK | `ON DELETE CASCADE` |
| `category` | TEXT NOT NULL | One of `air_quality`, `grow_units`, `system_health`, `backup_pipeline` |
| `severity` | TEXT NOT NULL | `info` / `warning` / `critical` (never `off` — those are filtered before insert) |
| `title` | TEXT NOT NULL | Human-readable. Mutated to `"Nx ..."` on coalesce |
| `body` | TEXT | Optional second line |
| `deep_link` | TEXT | URL the notification opens (e.g. `/incidents`, `/grow/3`) |
| `event_count` | INTEGER NOT NULL DEFAULT 1 | Incremented within the coalesce window |
| `delivered_count` | INTEGER NOT NULL DEFAULT 0 | Sum of successful push deliveries across this user's devices |
| `failed_count` | INTEGER NOT NULL DEFAULT 0 | Sum of failed deliveries (excluding `410 Gone`, which drops the sub) |
| `created_at` | DATETIME NOT NULL | First-event timestamp; coalesce window is anchored here |
| `read_at` | DATETIME | NULL until the user marks read via the inbox UI |

Index: `idx_notif_hist_user_time(user_id, created_at DESC)` —
drives the inbox feed query.

**Retention.** Rows older than 30 days are pruned once daily by a
daemon thread
([`mlss_monitor/notifications/cleanup.py`](../mlss_monitor/notifications/cleanup.py))
started from `app.py`'s `_start_background_services()`. The
30-day window matches the design spec — long enough to investigate
"why didn't I get notified about X?" a few weeks later, short enough
that the table stays small.

---

## Configuration

| Setting | Where | Default | Effect |
|---|---|---|---|
| `MLSS_DB_FILE` | env var (`config.py`) | `data/sensor_data.db` | Server DB path |
| `MLSS_GROW_IMAGES_DIR` | env var (`mlss_monitor/grow/photo_storage.py`) | `/var/lib/mlss/grow_images` | Where uploaded photos land on the MLSS Pi |
| `app_settings.grow_default_soak_window_min` | seeded by `grow_schema._seed_grow_data` | `30` | Default PID soak window (minutes) |
| `app_settings.grow_default_buffer_retention_days` | seeded by `grow_schema._seed_grow_data` | `7` | Default firmware buffer prune retention (days) |
| `app_settings.grow_disk_warn_pct` | seeded by `grow_schema._seed_grow_data` | `90` | Disk-usage threshold for the "MLSS storage almost full" alert |
| `app_settings.grow_holiday_mode` | seeded by `grow_schema._seed_grow_data` | `0` | Household-wide vacation flag — pumps suspended, light schedule continues |
| `app_settings.grow_images_dir` | seeded blank | `""` | DB-side override for `MLSS_GROW_IMAGES_DIR` (empty = use env var) |
| `app_settings.grow_enrollment_key_hash` | argon2-hashed by `_seed_grow_data` | random | Authorises `POST /api/grow/enroll`. Rotate via Settings → Grow. |
| `grow_units.buffer_retention_days` | per-unit override | NULL = use default | Per-unit buffer prune retention |
| `grow_units.soak_window_min_override` | per-unit override | NULL = use default | Per-unit PID soak window |

See [CONFIGURATION.md](CONFIGURATION.md) for the full env-var reference
on the air-quality side.

---

## See also

- [JSON_STORAGE_AUDIT.md](JSON_STORAGE_AUDIT.md) — current state of JSON-in-TEXT-column usage and the promote-to-typed-columns roadmap
- [PLANT_GROW_UNIT_ARCHITECTURE.md](PLANT_GROW_UNIT_ARCHITECTURE.md) — how the WS protocol, watchdog, and buffer use these tables
- [CONFIGURATION.md](CONFIGURATION.md) — env-var reference for MLSS server config
- Source: [`database/init_db.py`](../database/init_db.py),
  [`database/grow_schema.py`](../database/grow_schema.py),
  [`grow_unit/src/mlss_grow/buffer.py`](../grow_unit/src/mlss_grow/buffer.py)
