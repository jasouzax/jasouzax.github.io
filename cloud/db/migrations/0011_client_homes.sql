CREATE TABLE work_homes (
    subject_hash TEXT PRIMARY KEY,
    home_key TEXT NOT NULL UNIQUE,
    username TEXT NOT NULL UNIQUE,
    node_id TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE TABLE work_home_erasures (
    home_key TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    node_id TEXT NOT NULL,
    attempted_at INTEGER NOT NULL DEFAULT 0
);
