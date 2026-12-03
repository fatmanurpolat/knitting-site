/**
 * The dashboard password set in the panel, stored as scrypt hashes only. It
 * applies while ADMIN_PASSWORD (env) is the value it was set under: the
 * `env*` hash records that value, so changing ADMIN_PASSWORD on the server
 * and restarting brings the env password back (the way to recover a lost
 * panel password).
 */
export interface StoredAdminPassword {
  /** scrypt hash of the panel password (hex) and its salt. */
  readonly hash: string;
  readonly salt: string;
  /** scrypt hash of ADMIN_PASSWORD at the time of the change (hex) and its salt. */
  readonly envHash: string;
  readonly envSalt: string;
  /** Random; part of every login cookie, so a change signs out other devices. */
  readonly sessionKey: string;
  readonly changedAt: string;
}
