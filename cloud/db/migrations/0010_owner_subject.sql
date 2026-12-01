-- Email-bootstrapped owner rows are retained for auditing but grant no authority.
-- An explicit subject override or a successful one-time claim establishes ownership.
-- No foreign key: deleting an account must never reopen the one-time claim.
CREATE TABLE auth_owner_claims (
    id INTEGER PRIMARY KEY CHECK(id = 1), subject TEXT NOT NULL, claim_hash TEXT NOT NULL
);
