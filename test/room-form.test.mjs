// The create-room form's pure parts: the passcode wordlist and the input checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WORDS, suggestWords } from '../js/words.js';
import {
  passcodeProblem, organizerCodeProblem, attendeeNames, PASSCODE_MIN, ORGANIZER_WORDS,
} from '../js/rooms.js';

test('the wordlist has exactly 2048 distinct short lowercase words (11 bits each)', () => {
  assert.equal(WORDS.length, 2048);
  assert.equal(new Set(WORDS).size, 2048);
  assert.deepEqual(WORDS.filter((w) => !/^[a-z]{3,8}$/.test(w)), []);
});

test('suggestWords maps each 16-bit value to WORDS[value % 2048] and joins them with hyphens', () => {
  const real = crypto.getRandomValues;
  try {
    crypto.getRandomValues = (arr) => { arr.set([0, 2047, 2048, 65535].slice(0, arr.length)); return arr; };
    assert.equal(suggestWords(), [WORDS[0], WORDS[2047], WORDS[0], WORDS[2047]].join('-'));
    assert.equal(suggestWords(2), [WORDS[0], WORDS[2047]].join('-'));
  } finally {
    crypto.getRandomValues = real;
  }
  const words = suggestWords().split('-');
  assert.equal(words.length, 4);
  assert.ok(words.every((w) => WORDS.includes(w)));
  assert.equal(passcodeProblem(words.join('-')), '');
});

test('room passcode: at least 12 characters after trimming', () => {
  assert.equal(PASSCODE_MIN, 12);
  assert.equal(passcodeProblem('a'.repeat(12)), '');
  assert.match(passcodeProblem('a'.repeat(11)), /at least 12 characters/);
  assert.match(passcodeProblem(`   ${'a'.repeat(11)}   `), /at least 12 characters/);
});

test('organizer\'s code: 5 words of 3+ letters or 24+ characters, 10+ different characters, and not containing the passcode', () => {
  const passcode = 'maple-otter-cocoa-lantern';
  assert.equal(organizerCodeProblem('snow owl tea cup fig', passcode), '');
  assert.equal(organizerCodeProblem('fern-moss-dew-oak-pine', passcode), '');
  assert.equal(organizerCodeProblem('abcdefghijklmnopqrstuvwx', passcode), '');
  assert.match(organizerCodeProblem('abcdefghijklmnopqrstuvw', passcode), /at least 5 words or 24 characters/);
  assert.match(organizerCodeProblem('snow owl tea cup', passcode), /at least 5 words or 24 characters/);
  assert.match(organizerCodeProblem('snow owl tea cup a b c', passcode), /at least 5 words or 24 characters/);
  assert.match(organizerCodeProblem('a'.repeat(40), passcode), /at least 10 different characters/);
  assert.match(organizerCodeProblem('abab abab abab abab abab abab', passcode), /at least 10 different characters/);
  assert.equal(organizerCodeProblem('abcdefghi '.repeat(3), passcode), '', '9 letters plus the space make 10');
  assert.match(organizerCodeProblem('abcdeABCDE'.repeat(3), passcode), /at least 10 different characters/,
    'upper and lower case count as one character');
  assert.match(organizerCodeProblem('   ', passcode), /Choose an organizer's code/);
  for (const code of [' MAPLE-otter-cocoa-lantern ', 'maple-otter-cocoa-lantern-fig', 'fig maple otter cocoa lantern',
    'maple--otter  cocoa - lantern-fig', 'Fig-MAPLE-Otter-Cocoa-Lantern-Elk']) {
    assert.match(organizerCodeProblem(code, passcode), /must not contain the passcode/, code);
  }
  assert.equal(organizerCodeProblem('maple-otter-cocoa-fig-lantern', passcode), '', 'the passcode words in another order');
  assert.equal(organizerCodeProblem('snow owl tea cup fig', '------------'), '', 'a passcode of only hyphens refuses nothing');
});

test('a 6-word suggestion carries 66 bits and nearly always passes the organizer\'s code checks', () => {
  assert.equal(ORGANIZER_WORDS, 6);
  const codes = Array.from({ length: 200 }, () => suggestWords(ORGANIZER_WORDS));
  assert.ok(codes.every((c) => c.split('-').length === 6));
  assert.ok(codes.filter((c) => organizerCodeProblem(c, 'maple-otter-cocoa-lantern') === '').length >= 195);
});

test('the wordlist keeps at most one word of each sound-alike pair found in review', () => {
  const pairs = [['aisle', 'isle'], ['ant', 'aunt'], ['bare', 'bear'], ['beach', 'beech'], ['knight', 'night'],
    ['moose', 'mousse'], ['chili', 'chilly'], ['read', 'reed'], ['ferry', 'fairy']];
  assert.deepEqual(pairs.filter((pair) => pair.every((w) => WORDS.includes(w))), []);
});

test('attendee names: one per line, trimmed, blanks and case-insensitive repeats dropped, 2 to 30, up to 60 characters', () => {
  assert.deepEqual(attendeeNames('Ann\n  Bo  \n\nbo\nBO \nCy\n'), { names: ['Ann', 'Bo', 'Cy'] });
  assert.match(attendeeNames('Ann\nann\n\n').error, /at least 2 people/);
  const many = (n) => Array.from({ length: n }, (_, i) => `Person ${i}`).join('\n');
  assert.equal(attendeeNames(many(30)).names.length, 30);
  assert.match(attendeeNames(many(31)).error, /up to 30 people; this list has 31/);
  assert.deepEqual(attendeeNames(`${'x'.repeat(60)}\nBo`), { names: ['x'.repeat(60), 'Bo'] });
  assert.match(attendeeNames(`${'x'.repeat(61)}\nBo`).error, /longer than 60 characters/);
});
