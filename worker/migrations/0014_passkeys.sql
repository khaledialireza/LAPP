-- Signing in with a fingerprint or the face (passkeys, WebAuthn). Only the public key is kept;
-- the fingerprint or face itself never leaves the person's device.
CREATE TABLE passkeys (
  id          TEXT PRIMARY KEY,                  -- the credential's own id (base64url)
  user_id     INTEGER NOT NULL,
  public_key  TEXT NOT NULL,                     -- JWK
  counter     INTEGER NOT NULL DEFAULT 0,
  name        TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  last_used   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX passkeys_by_user ON passkeys(user_id);
-- a question that waits for its answer: used once, five minutes
CREATE TABLE passkey_challenges (
  challenge   TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,                     -- add · login
  user_id     INTEGER NOT NULL DEFAULT 0,
  expires     INTEGER NOT NULL
);
