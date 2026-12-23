import { startBot } from '@chatao/sdk';
import { duty, reply, runtime, startupLogLine } from './claude.js';

const running = await startBot({ duty, reply, runtime: runtime() });
console.log(startupLogLine(running.botName));
