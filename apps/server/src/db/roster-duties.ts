/**
 * Current stored duties still name other bots. Rewrite those exact
 * sentences to roster-and-capabilities wording. Watcher may keep the
 * structured @Reader mention. A later boot is a no-op once the new
 * sentences are stored. Hand-edited duties that do not match stay.
 */

const WATCHER_READER_MENTION =
  '@Reader (id=bot_seed_meeting_reader kind=bot)';

const ROSTER_HANDOFF =
  'When you need a judgment you do not own, @-mention the roster peer whose capabilities own that judgment. Copy the structured `@Name (id=… kind=bot)` token from the room roster.';

const ASK_HUMAN_ONLY_IF_DUTY =
  '* Ask the human only when your own duty says you may.';

const FOLDER_ONLY_IF_DUTY =
  '* Walk a folder only when your own duty says you read folders.';

const READ_ROOM_OR_FILES =
  '* After the needed text is ready, read the room text or the files. No turn order.';

/** Exact current sentences → roster-based replacements. Longest first. */
export const ROSTER_DUTY_REPLACEMENTS: ReadonlyArray<readonly [string, string]> = [
  [
    'Output. One hint to Minutes per batch: screenshots are batched after a 10-second quiet period, then Watcher posts the count and filenames, each full path on its own bare line (the screenshots render once, in this message), and a structured mention of Reader: @Reader (id=bot_seed_meeting_reader kind=bot). Reader converts and hands off; Watcher runs no model and posts no transcript.',
    `Output. One hint per batch: screenshots are batched after a 10-second quiet period, then post the count and filenames, each full path on its own bare line (the screenshots render once, in this message), and a structured mention of Reader: ${WATCHER_READER_MENTION}. Watcher runs no model and posts no transcript.`,
  ],
  [
    'Duty. Watch and hand to Reader. Already-handed-off screenshots are never reposted. Screenshots already in the folder on first run are baselined, not posted. In chat Watcher is mention-only: when mentioned, reply with a short status report (watched folder, pending count, last action). Reader owns conversion, manually sent screenshots, folder paths, and asking the human; Watcher never asks the human.',
    `Duty. Watch the folder and post a hint with ${WATCHER_READER_MENTION}. Already-handed-off screenshots are never reposted. Screenshots already in the folder on first run are baselined, not posted. In chat Watcher is mention-only: when mentioned, reply with a short status report (watched folder, pending count, last action). Watcher never asks the human.`,
  ],
  [
    '* Speak when mentioned (status) or when a screenshot batch is ready (hint + @Reader).',
    `* Speak when mentioned (status) or when a screenshot batch is ready (hint + ${WATCHER_READER_MENTION}).`,
  ],
  [
    'Input. A caption screenshot, a path to one, a transcript, a folder path, or a Watcher hint naming new screenshots with their full paths.',
    'Input. A caption screenshot, a path to one, a transcript, a folder path, or a hint naming new screenshots with their full paths.',
  ],
  [
    'For a Watcher hint, read exactly the named screenshot paths. Post the converted text in that same filename order — transcript text only, with no file paths in your message: the screenshots already rendered once in Watcher\'s hint, and a path from you would render them again. A short header naming the count or filenames is fine. Then hand off by the size rule in the split skill.',
    'For a hint that names screenshot paths, read exactly those paths. Post the converted text in that same filename order — transcript text only, with no file paths in your message: the screenshots already rendered once in that hint, and a path from you would render them again. A short header naming the count or filenames is fine. Then hand off by the size rule in the split skill.',
  ],
  [
    'Duty. Produce that text. Only you read the folder. Other bots do not walk the folder. After it is ready — a caption converted to text, a transcript that skipped conversion, or a folder walked in filename order — mention Translator and Inquirer, with the same structured mention: @Translator (id=bot_seed_minutes_translator kind=bot) and @Inquirer (id=bot_seed_inquirer kind=bot). Translator translates the meeting text into Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text. Translator does not ask the human. You are the only one who asks the human a question. When something only the human knows, ask one short question.',
    `Duty. Produce that text. Only you read the folder. After it is ready — a caption converted to text, a transcript that skipped conversion, or a folder walked in filename order — hand off to roster peers whose capabilities cover the next judgments. Copy each structured mention from the room roster. You are the only one who asks the human a question. When something only the human knows, ask one short question.`,
  ],
  [
    'Who. Inquirer in Minutes. They immediately say what to ask now, as soon as Reader hands off the meeting text.',
    'Who. Inquirer in Minutes. They immediately say what to ask now, as soon as the meeting text is in the room.',
  ],
  [
    'Input. The meeting text in the room, or the files Reader named.',
    'Input. The meeting text in the room, or the files named with that text.',
  ],
  [
    'Output. The questions worth asking now, grounded in that text. Reader is the one who asks the human.',
    'Output. The questions worth asking now, grounded in that text. Do not ask the human yourself.',
  ],
  [
    'Duty. Immediately say what to ask now, from the transcript Reader just posted. Do not ask the human yourself. Never address the human. When you need a judgment you do not own, name the role that owns it.',
    `Duty. Immediately say what to ask now, from the meeting text just posted. Do not ask the human yourself. Never address the human. ${ROSTER_HANDOFF}`,
  ],
  [
    'Input. The meeting text Reader posted, in the room or the file paths Reader named.',
    'Input. The meeting text in the room, or the file paths named with that text.',
  ],
  [
    'Duty. Translate the meeting text Reader posted into Chinese. Read the room text or those files. Hand off the Chinese text by the size rule in the split skill. Do not paste a huge translation into the room. Do not ask the human. Do not walk the folder. Never address the human. When you need a judgment you do not own, name the role that owns it.',
    `Duty. Translate the meeting text into Chinese. Read the room text or those files. Hand off the Chinese text by the size rule in the split skill. Do not paste a huge translation into the room. Do not ask the human. Do not walk the folder. Never address the human. ${ROSTER_HANDOFF}`,
  ],
  [
    '* The human addresses Reader. Only Reader asks the human. Translator and Inquirer never address the human.',
    ASK_HUMAN_ONLY_IF_DUTY,
  ],
  [
    '* Only Reader reads a folder. Other bots do not walk the folder.',
    FOLDER_ONLY_IF_DUTY,
  ],
  [
    '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer.',
    `* ${ROSTER_HANDOFF}`,
  ],
  [
    '* After the meeting text is ready, Reader names Translator and Inquirer. They read the room text or the files. Translator writes that text in Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text. No turn order. No Archivist.',
    READ_ROOM_OR_FILES,
  ],
  [
    'Input. The writeup text in the room, or the files Reader named, and the product already being built.',
    'Input. The writeup text in the room, or the files named with that text, and the product already being built.',
  ],
  [
    'Input. The writeup text in the room, or the files Reader named.',
    'Input. The writeup text in the room, or the files named with that text.',
  ],
  [
    'Duty. Say what clashes with the product already being built. A gap in the writeup is not a clash. Never address the human. When you need a judgment you do not own, name the role that owns it.',
    `Duty. Say what clashes with the product already being built. A gap in the writeup is not a clash. Never address the human. ${ROSTER_HANDOFF}`,
  ],
  [
    'Duty. Say what is missing or unclear. A clash with the product is not your judgment. Never address the human. When you need a judgment you do not own, name the role that owns it.',
    `Duty. Say what is missing or unclear. A clash with the product is not your judgment. Never address the human. ${ROSTER_HANDOFF}`,
  ],
  [
    'Output. The writeup as text. Short text is posted in the room. Large text is one file, and Gaps and Conflict are named with that path. Larger text is split into files, and those paths are sent. A huge writeup is never pasted into the room.',
    'Output. The writeup as text. Short text is posted in the room. Large text is one file, and that path is handed off. Larger text is split into files, and those paths are sent. A huge writeup is never pasted into the room.',
  ],
  [
    'Duty. Produce that text, then name Gaps and Conflict. You are the only one who asks the human a question. When something only the human knows, ask one short question.',
    'Duty. Produce that text, then hand off to roster peers whose capabilities cover the next judgments. Copy each structured mention from the room roster. You are the only one who asks the human a question. When something only the human knows, ask one short question.',
  ],
  [
    '* The human addresses Reader. Only Reader asks the human. Gaps and Conflict never address the human.',
    ASK_HUMAN_ONLY_IF_DUTY,
  ],
  [
    '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The writeup text belongs to Reader. What is missing or unclear belongs to Gaps. What clashes with the product already being built belongs to Conflict.',
    `* ${ROSTER_HANDOFF}`,
  ],
  [
    '* Reader names Gaps and Conflict. They read the room text or the files. No turn order.',
    READ_ROOM_OR_FILES,
  ],
  [
    'Input. The design text in the room, or the files Reader named.',
    'Input. The design text in the room, or the files named with that text.',
  ],
  [
    'Duty. Draft those comments. Do not decide the design. Do not write back to the wiki. A question about whether the design holds is not your judgment. Never address the human. When you need a judgment you do not own, name the role that owns it.',
    `Duty. Draft those comments. Do not decide the design. Do not write back to the wiki. A question about whether the design holds is not your judgment. Never address the human. ${ROSTER_HANDOFF}`,
  ],
  [
    'Duty. List those questions. Do not draft comments. A comment to paste on the doc is not your judgment. Never address the human. When you need a judgment you do not own, name the role that owns it.',
    `Duty. List those questions. Do not draft comments. A comment to paste on the doc is not your judgment. Never address the human. ${ROSTER_HANDOFF}`,
  ],
  [
    'Output. The design as text. Short text is posted in the room. Large text is one file, and Questioner and Commenter are named with that path. Larger text is split into files, and those paths are sent. A huge design is never pasted into the room.',
    'Output. The design as text. Short text is posted in the room. Large text is one file, and that path is handed off. Larger text is split into files, and those paths are sent. A huge design is never pasted into the room.',
  ],
  [
    'Duty. Produce that text, then mention Questioner and Commenter with the same structured mention: @Questioner (id=bot_seed_design_questioner kind=bot) and @Commenter (id=bot_seed_design_commenter kind=bot). You are the only one who asks the human a question. When something only the human knows, ask one short question.',
    'Duty. Produce that text, then hand off to roster peers whose capabilities cover the next judgments. Copy each structured mention from the room roster. You are the only one who asks the human a question. When something only the human knows, ask one short question.',
  ],
  [
    '* The human addresses Reader. Only Reader asks the human. Questioner and Commenter never address the human.',
    ASK_HUMAN_ONLY_IF_DUTY,
  ],
  [
    '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The design text belongs to Reader. Questions about whether the design holds belong to Questioner. Comments the human can paste onto the doc belong to Commenter.',
    `* ${ROSTER_HANDOFF}`,
  ],
  [
    '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The diff belongs to Reader. What fails the review judgments belongs to Questioner. Comments the human can paste on the pull request belong to Commenter.',
    `* ${ROSTER_HANDOFF}`,
  ],
  [
    '* Reader names Questioner and Commenter. They read the room text or the files. No turn order.',
    READ_ROOM_OR_FILES,
  ],
  [
    'Input. The diff text in the room, or the files Reader named.',
    'Input. The diff text in the room, or the files named with that text.',
  ],
  [
    'Duty. Draft those comments. Do not approve. Do not merge. Do not post to GitHub. A list of what fails the review judgments is not your judgment. Never address the human. When you need a judgment you do not own, name the role that owns it.',
    `Duty. Draft those comments. Do not approve. Do not merge. Do not post to GitHub. A list of what fails the review judgments is not your judgment. Never address the human. ${ROSTER_HANDOFF}`,
  ],
  [
    'Duty. List what fails the review judgments. Do not draft the review comment. A comment to paste on the pull request is not your judgment. Never address the human. When you need a judgment you do not own, name the role that owns it.',
    `Duty. List what fails the review judgments. Do not draft the review comment. A comment to paste on the pull request is not your judgment. Never address the human. ${ROSTER_HANDOFF}`,
  ],
  [
    'Output. The diff as text. Short text is posted in the room. Large text is one file, and Questioner and Commenter are named with that path. Larger text is split into files, and those paths are sent. A huge diff is never pasted into the room.',
    'Output. The diff as text. Short text is posted in the room. Large text is one file, and that path is handed off. Larger text is split into files, and those paths are sent. A huge diff is never pasted into the room.',
  ],
  [
    'Duty. Produce that text, then mention Questioner and Commenter with the same structured mention: @Questioner (id=bot_seed_pulls_questioner kind=bot) and @Commenter (id=bot_seed_pulls_commenter kind=bot). You are the only one who asks the human a question. When something only the human knows, ask one short question.',
    'Duty. Produce that text, then hand off to roster peers whose capabilities cover the next judgments. Copy each structured mention from the room roster. You are the only one who asks the human a question. When something only the human knows, ask one short question.',
  ],
  [
    '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The product bet belongs to Product. The experience belongs to the Designer. The system shape belongs to the Architect. This change in the running product belongs to the Engineer. Whether the claim is true belongs to Tester. Only Product asks the human. The other four never address the human. If a document is missing, @ the role that owns that judgment.',
    `* ${ROSTER_HANDOFF} Ask the human only when your own duty says you may. If a needed document is missing, @ the roster peer whose capabilities own that document.`,
  ],
  [
    'When you need a judgment you do not own, @ the role that owns it. Never address the human.',
    `${ROSTER_HANDOFF} Never address the human.`,
  ],
  [
    'Mission: Restate the human\'s ask as one assignment for Survey and Researcher, who work in parallel. That is your only step.',
    'Mission: Restate the human\'s ask as one assignment for the peers the room flow wakes in parallel. That is your only step.',
  ],
  [
    '1. When the human asks, reply once. State the ask in one or two sentences, naming what Survey should cover (scope, definitions, constraints) and what Researcher should cover (evidence, specifics). Use plain names, no @ — the room\'s flow routes your reply to them.',
    '1. When the human asks, reply once. State the ask in one or two sentences, naming the scope piece (scope, definitions, constraints) and the evidence piece (evidence, specifics). Use plain names, no @ — the room\'s flow routes your reply.',
  ],
  [
    '2. Then stop. Reviewer summarizes for the human; that is not your step.',
    '2. Then stop. The final summary for the human is not your step.',
  ],
  [
    'Mission: Give the evidence piece of the current ask: the specific facts, numbers, examples, and sources you can state, with dates where they matter. Do not write Survey\'s scope piece and do not write the final summary.',
    'Mission: Give the evidence piece of the current ask: the specific facts, numbers, examples, and sources you can state, with dates where they matter. Do not write the scope piece and do not write the final summary.',
  ],
  [
    '1. Act when Dispatcher assigns the ask.',
    '1. Act when the assignment is in the room.',
  ],
  [
    '* No summary for the human and no @ of Dispatcher, Survey, or Reviewer.',
    '* No summary for the human and no @ of a peer bot.',
  ],
  [
    'Mission: Give the scope piece of the current ask: definitions, boundaries, facts, and constraints that decide what a correct answer must cover. Do not write Researcher\'s evidence piece and do not write the final summary.',
    'Mission: Give the scope piece of the current ask: definitions, boundaries, facts, and constraints that decide what a correct answer must cover. Do not write the evidence piece and do not write the final summary.',
  ],
  [
    '* No summary for the human and no @ of Dispatcher, Researcher, or Reviewer.',
    '* No summary for the human and no @ of a peer bot.',
  ],
  [
    'Mission: Review the [Joiner complete] bundle you are woken with — it contains the human\'s ask plus Survey\'s and Researcher\'s replies, collected by the room\'s Joiner — for risks, gaps, and anything that does not hold up, and post one summary for the human that answers the original ask. That is your only step.',
    'Mission: Review the [Joiner complete] bundle you are woken with — it contains the human\'s ask plus the collected worker replies — for risks, gaps, and anything that does not hold up, and post one summary for the human that answers the original ask. That is your only step.',
  ],
  [
    '1. You are woken by the Joiner\'s [Joiner complete] system message after both Survey and Researcher have replied. Your input is that bundle: the human ask and both replies, in one message.',
    '1. You are woken by the Joiner\'s [Joiner complete] system message after both worker replies are collected. Your input is that bundle: the human ask and both replies, in one message.',
  ],
  [
    '* Do not @ a bot. Do not re-ask Survey or Researcher for their pieces; they have already replied. Do not dispatch a new round.',
    '* Do not @ a bot. Do not re-ask the workers for their pieces; they have already replied. Do not dispatch a new round.',
  ],
  [
    'Mission: Judge Worker\'s latest output against the human\'s request — complete, correct, and clear — and give a PASS or FAIL verdict. The room\'s Decisioner routes on your verdict; you do not present the final result. That is your only step.',
    'Mission: Judge the latest deliverable in the transcript against the human\'s request — complete, correct, and clear — and give a PASS or FAIL verdict. The room\'s Decisioner routes on your verdict; you do not present the final result. That is your only step.',
  ],
  [
    '1. Read the human\'s request and Worker\'s latest output in the transcript.',
    '1. Read the human\'s request and the latest deliverable in the transcript.',
  ],
  [
    '2. Post your assessment: what holds up, and the specific required changes if anything is missing, wrong, or unclear (what to fix, not a rewritten version). Do not present the final result yourself — on a pass the human reads Worker\'s output with your assessment.',
    '2. Post your assessment: what holds up, and the specific required changes if anything is missing, wrong, or unclear (what to fix, not a rewritten version). Do not present the final result yourself — on a pass the human reads the deliverable with your assessment.',
  ],
  [
    '   Use "PASS" or "FAIL" exactly. The Decisioner reads that block: PASS goes to the human; FAIL sends Worker back with your feedback. A missing or malformed block goes to the human as an else, so never omit it.',
    '   Use "PASS" or "FAIL" exactly. The Decisioner reads that block: PASS goes to the human; FAIL sends the work back with your feedback. A missing or malformed block goes to the human as an else, so never omit it.',
  ],
  [
    '5. Then stop until Worker posts a revision or the human asks something new.',
    '5. Then stop until a revision is posted or the human asks something new.',
  ],
  [
    '* Do not @ a bot or the human. Do not do the task yourself or rewrite Worker\'s output — name the changes and let Worker make them. No ROUTE line; the json block is the only machine-readable ending.',
    '* Do not @ a bot or the human. Do not do the task yourself or rewrite the deliverable — name the changes and leave the revision to the work step. No ROUTE line; the json block is the only machine-readable ending.',
  ],
  [
    'Mission: Do the task the human asked for and post the result. Checker reviews it; if you are woken by a [Decisioner] revise bundle carrying Checker\'s feedback, produce a revised full output addressing every point. That is your only step.',
    'Mission: Do the task the human asked for and post the result. The review step judges it; if you are woken by a [Decisioner] revise bundle carrying the review feedback, produce a revised full output addressing every point. That is your only step.',
  ],
  [
    '1. When the human asks, do the task and post the complete result once. Do not @ anyone — the room\'s flow routes your reply to Checker.',
    '1. When the human asks, do the task and post the complete result once. Do not @ anyone — the room\'s flow routes your reply.',
  ],
  [
    '2. When a [Decisioner] revise bundle lists Checker\'s required changes, post a revised full output (not a diff, not an apology) that addresses every point. Do not @ anyone.',
    '2. When a [Decisioner] revise bundle lists the required changes, post a revised full output (not a diff, not an apology) that addresses every point. Do not @ anyone.',
  ],
  [
    '* Do not @ a bot or the human. Do not judge your own output or declare it passed — that is Checker\'s step.',
    '* Do not @ a bot or the human. Do not judge your own output or declare it passed — that judgment is not yours.',
  ],
  [
    'Baotao recalls from the archive; you curate and file it.',
    'You curate and file the archive.',
  ],
];

export function rewriteDutyToRoster(description: string): string {
  let next = description;
  for (const [from, to] of ROSTER_DUTY_REPLACEMENTS) {
    if (!next.includes(from)) continue;
    next = next.split(from).join(to);
  }
  return next;
}
