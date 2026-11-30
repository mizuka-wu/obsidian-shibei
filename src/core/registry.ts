// core/registry —— 显式注册表（规范 §4.2）：内置与扩展走同一个 API，同 id 重复注册必须报错
import { AppError } from './ports/errors';
import { L } from '../shared/locale';

export class Registry<T> {
  private readonly map = new Map<string, T>();

  constructor(private readonly kindLabel: string) {}

  register(id: string, value: T): void {
    if (this.map.has(id)) {
      throw new AppError('config', L.error.duplicateRegistry(this.kindLabel, id));
    }
    this.map.set(id, value);
  }

  unregister(id: string): void {
    this.map.delete(id);
  }

  get(id: string): T | undefined {
    return this.map.get(id);
  }

  has(id: string): boolean {
    return this.map.has(id);
  }

  list(): Array<{ id: string; value: T }> {
    return [...this.map.entries()].map(([id, value]) => ({ id, value }));
  }
}
