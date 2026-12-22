/** Process entry: read env, connect the bot, and start. Duty lives in openai.ts. */
import { startBot } from '@chatao/sdk';
import { duty, model } from './openai.js';

await startBot({ duty, model });
