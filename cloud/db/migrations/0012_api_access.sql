-- Custom API authority is separate from the website's host-only session cookie.
CREATE TABLE api_access_sessions (
    token_hash TEXT PRIMARY KEY,
    session_hash TEXT NOT NULL REFERENCES auth_sessions(token_hash) ON DELETE CASCADE,
    subject TEXT NOT NULL,
    origin TEXT NOT NULL,
    expires_at INTEGER NOT NULL
);
CREATE INDEX api_access_sessions_expiry ON api_access_sessions(expires_at);
CREATE TABLE api_access_tickets (
    token_hash TEXT PRIMARY KEY,
    session_hash TEXT NOT NULL REFERENCES auth_sessions(token_hash) ON DELETE CASCADE,
    subject TEXT NOT NULL,
    origin TEXT NOT NULL,
    path TEXT NOT NULL,
    expires_at INTEGER NOT NULL
);
CREATE INDEX api_access_tickets_expiry ON api_access_tickets(expires_at);
