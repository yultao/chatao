import { startBot } from '@chatao/sdk';
import { duty, reply, runtime } from './openai.js';

await startBot({ duty, reply, runtime: runtime() });
