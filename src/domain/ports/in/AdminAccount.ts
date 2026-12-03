/**
 * Driving (inbound) port for the single dashboard account: log-in checks,
 * the login-cookie version and the password change.
 */
export interface AdminAccount {
  /** False when ADMIN_PASSWORD is empty: the dashboard is off. */
  enabled(): boolean;
  /** The password can be changed in the panel (needs a database to keep it). */
  canChangePassword(): boolean;
  /** A panel-set password is in use (instead of ADMIN_PASSWORD). */
  usingPanelPassword(): boolean;
  verify(user: string, password: string): Promise<boolean>;
  /** Changes when the password changes; login cookies carry it. */
  sessionVersion(): string;
  /** Set a new password (the caller checked the current one). Throws ValidationError. */
  changePassword(next: string): Promise<void>;
}
