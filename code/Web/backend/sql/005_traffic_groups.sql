BEGIN;

CREATE TABLE IF NOT EXISTS traffic_groups (
 id UUID PRIMARY KEY,
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS traffic_groups_name_idx
 ON traffic_groups(lower(trim(name)));

CREATE TABLE IF NOT EXISTS traffic_group_intersections (
 group_id UUID NOT NULL REFERENCES traffic_groups(id) ON DELETE CASCADE,
 intersection_id UUID NOT NULL REFERENCES intersections(id) ON DELETE CASCADE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(group_id,intersection_id)
);
CREATE INDEX IF NOT EXISTS traffic_group_intersections_intersection_idx
 ON traffic_group_intersections(intersection_id,group_id);

CREATE TABLE IF NOT EXISTS embedded_command_batches (
 id UUID PRIMARY KEY,
 group_id UUID REFERENCES traffic_groups(id) ON DELETE SET NULL,
 group_name TEXT,
 red_axis TEXT NOT NULL CHECK(red_axis IN ('north_south','east_west')),
 red_seconds INTEGER NOT NULL CHECK(red_seconds BETWEEN 10 AND 180),
 actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
 target_count INTEGER NOT NULL CHECK(target_count > 0),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS embedded_command_batches_group_idx
 ON embedded_command_batches(group_id,created_at DESC);

CREATE TABLE IF NOT EXISTS embedded_command_batch_items (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 batch_id UUID NOT NULL REFERENCES embedded_command_batches(id) ON DELETE CASCADE,
 intersection_id UUID NOT NULL,
 intersection_name TEXT NOT NULL CHECK(length(trim(intersection_name)) BETWEEN 1 AND 120),
 device_id UUID,
 device_name TEXT,
 command_id INTEGER UNIQUE REFERENCES embedded_commands(id) ON DELETE SET NULL,
 outcome TEXT NOT NULL CHECK(outcome IN ('queued','failed','skipped')),
 error_message TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(batch_id,intersection_id)
);
CREATE INDEX IF NOT EXISTS embedded_command_batch_items_batch_idx
 ON embedded_command_batch_items(batch_id,id);

COMMIT;
