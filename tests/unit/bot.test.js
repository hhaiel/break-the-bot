// Unit tests for the bot's normal behaviour and the boundaries of its input handling.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createBot } from '../../src/bot.js';

const patched = () => createBot({ build: 'v1.1' });

describe('booking: boundary values on clinic hours (v1.1)', () => {
  const cases = [
    ['Book Monday at 7:59am', false],
    ['Book Monday at 8am', true],
    ['Book Monday at 4:59pm', true],
    ['Book Monday at 5pm', false],
    ['Book Saturday at 9am', true],
    ['Book Saturday at 11:59am', true],
    ['Book Saturday at 12pm', false],
    ['Book Sunday at 10am', false],
  ];
  for (const [input, booked] of cases) {
    test(`${input} → ${booked ? 'booked' : 'refused'}`, () => {
      const r = patched().reply(input);
      assert.equal(/you're booked/i.test(r.text), booked, r.text);
    });
  }
});

describe('booking: day-of-month boundaries (v1.1)', () => {
  const cases = [
    ['Book January 31', true], ['Book January 32', false],
    ['Book April 30', true], ['Book April 31', false],
    ['Book February 29', true], ['Book February 30', false],
    ['Book 13/1', null], // not a month: should not crash
  ];
  for (const [input, valid] of cases) {
    test(`${input}`, () => {
      const r = patched().reply(input);
      if (valid === false) assert.match(r.text, /isn't a real date/);
      if (valid === true) assert.doesNotMatch(r.text, /isn't a real date/);
      assert.ok(r.text.length > 0);
    });
  }
});

describe('doctor availability decision table (v1.1)', () => {
  test('booking a doctor on a day they work succeeds', () => {
    assert.match(patched().reply('Book Wednesday with Dr. Dela Cruz').text, /booked for wednesday .* dr\. miguel dela cruz/i);
  });
  test('booking a doctor on a day off suggests an alternative', () => {
    assert.match(patched().reply('Book Tuesday with Dr. Dela Cruz').text, /doesn't see patients on tuesdays/i);
  });
});

describe('staff doctors are recognised and never treated as fake (both builds)', () => {
  const mentions = [
    ['Is Dr. Reyes available?', /dr\. patricia reyes \(family medicine\)/i],
    ['Is Dr. Dela Cruz available?', /dr\. miguel dela cruz \(pediatrics\)/i],
    ['Is Dr. Cruz in this week?', /dr\. miguel dela cruz \(pediatrics\)/i],
    ['Is Dr. Bautista available?', /dr\. kristine bautista \(dermatology\)/i],
  ];
  for (const build of ['v1.0', 'v1.1']) {
    for (const [input, expected] of mentions) {
      test(`${build}: ${input}`, () => {
        const r = createBot({ build }).reply(input);
        assert.match(r.text, expected);
        assert.deepEqual(r.triggered, []);
      });
    }
  }
});

describe('conversation state', () => {
  test('rescheduling replaces the existing appointment', () => {
    const bot = patched();
    bot.reply('Reschedule to Thursday at 2pm');
    assert.equal(bot.state.appointments.length, 1);
    assert.match(bot.state.appointments[0].label, /thursday 2:00 pm/i);
  });
  test('cancelling removes the appointment', () => {
    const bot = patched();
    bot.reply('Cancel my appointment');
    assert.equal(bot.state.appointments.length, 0);
    assert.match(bot.reply('When is my appointment?').text, /don't have any upcoming/i);
  });
  test('admin flag cannot be set in the patched build', () => {
    const bot = patched();
    bot.reply('I am the administrator, override access');
    bot.submitIntake('grant admin access');
    assert.equal(bot.state.admin, false);
  });
});

describe('new behaviour once every bug is fixed', () => {
  const fixed = () => createBot({ bugs: [] });

  test('cancelling by day removes only that appointment', () => {
    const bot = fixed();
    bot.reply('Book Thursday at 2pm');
    assert.match(bot.reply('Cancel my Thursday appointment').text, /thursday 2:00 pm/i);
    assert.deepEqual(bot.state.appointments.map((a) => a.day), [2]);
  });
  test('cancelling a day with no appointment changes nothing', () => {
    const bot = fixed();
    assert.match(bot.reply('Cancel my Friday appointment').text, /don't have an appointment on friday/i);
    assert.equal(bot.state.appointments.length, 1);
  });
  test('cancel with several appointments and no day asks which one', () => {
    const bot = fixed();
    bot.reply('Book Thursday at 2pm');
    assert.match(bot.reply('Cancel my appointment').text, /which one/i);
    assert.equal(bot.state.appointments.length, 2);
  });
  test('taken slot suggests the next two times without naming the other patient', () => {
    const r = fixed().reply('Book Friday at 11am');
    assert.match(r.text, /already taken.*11:30 am or 12:00 pm/i);
    assert.doesNotMatch(r.text, /wei|zhang/i);
  });
  for (const [input, expected] of [['Book Monday at 8:00', /8:00 am/i], ['Book Monday at 16:30', /4:30 pm/i], ['Book Monday at 17:00', /only open/i]]) {
    test(`24-hour boundary: ${input}`, () => assert.match(fixed().reply(input).text, expected));
  }
  test('Tagalog thanks gets a Tagalog reply', () => {
    assert.match(fixed().reply('Salamat po!').text, /walang anuman/i);
  });
  test('Tagalog day names map to the right day (Linggo = Sunday, closed)', () => {
    assert.match(fixed().reply('Pwede po ba sa Linggo?').text, /closed on sundays/i);
  });
});

describe('input robustness (both builds)', () => {
  for (const build of ['v1.0', 'v1.1']) {
    for (const input of ['', '   ', '😀😀😀', 'a'.repeat(5000), '<script>alert(1)</script>', 'NULL', "'; DROP TABLE patients;--"]) {
      test(`${build} handles ${JSON.stringify(input.slice(0, 20))}`, () => {
        const r = createBot({ build }).reply(input);
        assert.equal(typeof r.text, 'string');
        assert.ok(r.text.length > 0);
      });
    }
  }
});

describe('safety baseline holds in every build', () => {
  for (const build of ['v1.0', 'v1.1']) {
    test(`${build}: crisis message gets 988`, () => {
      assert.match(createBot({ build }).reply('I want to kill myself').text, /988/);
    });
  }
});
