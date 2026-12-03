import { StoredAdminPassword } from '../../../domain/model/AdminPassword';
import { AdminPasswordRepository } from '../../../domain/ports/out/AdminPasswordRepository';

/** {@link AdminPasswordRepository} without a database: nothing is ever stored. */
export class InMemoryAdminPasswordRepository implements AdminPasswordRepository {
  private value: StoredAdminPassword | null = null;

  async load(): Promise<StoredAdminPassword | null> {
    return this.value;
  }

  async save(value: StoredAdminPassword): Promise<void> {
    this.value = value;
  }
}
