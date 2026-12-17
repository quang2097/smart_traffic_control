BEGIN;
ALTER TABLE embedded_devices ADD COLUMN IF NOT EXISTS controller_mode TEXT NOT NULL DEFAULT 'queue'
 CHECK(controller_mode IN ('queue','simulation_mirror'));
CREATE TABLE IF NOT EXISTS embedded_simulation_links (
 device_id UUID PRIMARY KEY REFERENCES embedded_devices(id) ON DELETE CASCADE,
 id UUID NOT NULL UNIQUE,
 run_id UUID NOT NULL UNIQUE,
 actor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 source TEXT NOT NULL CHECK(source IN ('client','server')),
 groups INTEGER[] NOT NULL CHECK(cardinality(groups) BETWEEN 1 AND 4),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMIT;
