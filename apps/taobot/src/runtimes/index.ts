import { createAgentaoRuntime } from './agentao.js';
import { createClaudeCodeRuntime } from './claude-code.js';
import { createEchoRuntime } from './echo.js';
import type { RuntimeAdapter, RuntimeId } from './types.js';

export type { RuntimeAdapter, RuntimeContext, RuntimeId, RuntimeResult } from './types.js';
export { emptySession } from './types.js';
export { createEchoRuntime } from './echo.js';
export {
  createAgentaoRuntime,
  resolveAgentaoOptions,
} from './agentao.js';
export {
  createClaudeCodeRuntime,
  isClaudeCliAvailable,
  resolveClaudeBin,
} from './claude-code.js';

export function createRuntime(id: RuntimeId): RuntimeAdapter {
  switch (id) {
    case 'echo':
      return createEchoRuntime();
    case 'agentao':
      return createAgentaoRuntime();
    case 'claude-code':
      return createClaudeCodeRuntime();
    default: {
      const _exhaustive: never = id;
      throw new Error(`Unknown runtime: ${_exhaustive}`);
    }
  }
}
