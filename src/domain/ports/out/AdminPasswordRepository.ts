import { StoredAdminPassword } from '../../model/AdminPassword';

/** Driven (outbound) port: where the panel-set dashboard password is kept. */
export interface AdminPasswordRepository {
  /** The stored password, or null if it was never changed in the panel. */
  load(): Promise<StoredAdminPassword | null>;
  save(value: StoredAdminPassword): Promise<void>;
}
