import { startBot } from '@chatao/sdk';
import { duty, reply, runtime } from './claude.js';

await startBot({ duty, reply, runtime: runtime() });
