/**
 * Run: npx tsx apps/client/scripts/test-sidebar-members.ts
 */
import assert from 'node:assert/strict';
import { showRemoveMemberAction } from '../src/chat/memberMenu.ts';
import { titleCaseRoomName } from '../src/chat/roomTitle.ts';

assert.equal(titleCaseRoomName('english'), 'English');
assert.equal(titleCaseRoomName('ENGLISH'), 'English');
assert.equal(titleCaseRoomName('dev team'), 'Dev Team');
assert.equal(titleCaseRoomName('DEV TEAM'), 'Dev Team');
assert.equal(titleCaseRoomName('Dev Team'), 'Dev Team');
assert.equal(titleCaseRoomName('  hub   room '), '  Hub   Room ');
assert.equal(titleCaseRoomName('Minutes'), 'Minutes');
assert.equal(titleCaseRoomName('minutes'), 'Minutes');
assert.equal(titleCaseRoomName('MINUTES'), 'Minutes');
assert.equal(titleCaseRoomName('Devs'), 'Devs');
assert.equal(titleCaseRoomName('Review'), 'Review');

assert.equal(showRemoveMemberAction(true, 'user_me', 'user_other'), true);
assert.equal(showRemoveMemberAction(true, 'user_me', 'bot_reader'), true);
assert.equal(showRemoveMemberAction(true, 'user_me', 'user_me'), false);
assert.equal(showRemoveMemberAction(false, 'user_me', 'user_other'), false);
assert.equal(showRemoveMemberAction(true, undefined, 'user_other'), false);

console.log('sidebar member tests ok');
