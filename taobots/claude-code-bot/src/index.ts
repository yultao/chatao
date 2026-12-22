/** Process entry: read env, connect the bot, and start. Duty lives in claude.ts. */
import { startBot } from '@chatao/sdk';
import { duty, model } from './claude.js';

await startBot({ duty, model });
