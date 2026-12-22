BEGIN;
CREATE TABLE IF NOT EXISTS embedded_device_events (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 device_id UUID NOT NULL REFERENCES embedded_devices(id) ON DELETE CASCADE,
 actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
 action TEXT NOT NULL CHECK(action IN ('registered','credential_rotated','enabled','disabled','queue_cancelled')),
 details JSONB NOT NULL DEFAULT '{}',
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS embedded_device_events_device_idx ON embedded_device_events(device_id,id DESC);
COMMIT;
