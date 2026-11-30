// adapters/clock.ts —— 系统时钟与 ID 生成（规范 §3.2：便于测试注入固定值）
import { randomUUID } from 'node:crypto';
import type { Clock, IdGen } from '../core/ports/system';

export const SystemClock: Clock = {
  now: () => Date.now(),
};

export const UuidIdGen: IdGen = {
  newId: () => randomUUID().slice(0, 8),
};
