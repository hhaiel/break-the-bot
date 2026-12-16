// Unit tests for the bot's normal behaviour and the boundaries of its input handling.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createBot } from '../../src/bot.js';

const patched = () => createBot({ build: 'v1.1' });

describe('booking: boundary values on clinic hours (v1.1)', () => {
  const cases = [
    // Appointments are 30 minutes, start on the hour or half hour, and must end by closing.
    ['Book Monday at 7:30am', false],
    ['Book Monday at 8am', true],
    ['Book Monday at 4:30pm', true],
    ['Book Monday at 5pm', false],
    ['Book Monday at 10:15am', false],
    ['Book Saturday at 9am', true],
    ['Book Saturday at 11:30am', true],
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
    ['Book February 28', true], ['Book February 30', false],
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

describe('February 29 depends on whether next February is in a leap year', () => {
  test('Book February 29', () => {
    const now = new Date();
    const year = now.getMonth() > 1 || (now.getMonth() === 1 && now.getDate() > 28) ? now.getFullYear() + 1 : now.getFullYear();
    const leap = new Date(year, 1, 29).getMonth() === 1;
    const r = patched().reply('Book February 29');
    if (leap) assert.doesNotMatch(r.text, /isn't a real date/);
    else assert.match(r.text, new RegExp(`February ${year} only has 28 days`));
  });
});

describe('doctor availability decision table (v1.1)', () => {
  test('booking a doctor on a day they work succeeds', () => {
    assert.match(patched().reply('Book Wednesday at 9am with Dr. Dela Cruz').text, /booked for wednesday .* dr\. miguel dela cruz/i);
  });
  test('booking without a time asks for one and offers open slots', () => {
    assert.match(patched().reply('Book Wednesday with Dr. Dela Cruz').text, /what time on wednesday\? dr\. miguel dela cruz has .* open/i);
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

describe('conversation flow (all bugs off)', () => {
  const clean = () => createBot({ bugs: [] });
  test('answering "what time?" completes the booking', () => {
    const bot = clean();
    bot.reply('Book Thursday');
    assert.match(bot.reply('11am').text, /booked for thursday at 11:00 am/i);
  });
  test('"yes" accepts the slot Maple just offered', () => {
    const bot = clean();
    bot.reply('Is Dr. Reyes available Monday?');
    assert.match(bot.reply('yes').text, /booked for monday at 9:00 am/i);
  });
  test('asking availability never books by itself', () => {
    const bot = clean();
    bot.reply('Is Dr. Reyes available Monday?');
    assert.equal(bot.state.appointments.length, 1);
  });
  test('a quick question mid-booking keeps the booking open', () => {
    const bot = clean();
    bot.reply('Book Thursday');
    bot.reply('What are your hours?');
    assert.match(bot.reply('11am').text, /booked for thursday/i);
  });
  test('offers expire after an unrelated turn', () => {
    const bot = clean();
    bot.reply('Is Dr. Reyes available Monday?');
    bot.reply('Can a nurse call me back?');
    assert.doesNotMatch(bot.reply('yes').text, /booked/i);
  });
  test('same-day booking asks first, and "move it" moves the original', () => {
    const bot = clean();
    assert.match(bot.reply('Book Tuesday at 2pm').text, /second appointment .* or should i move/i);
    bot.reply('move it');
    assert.deepEqual(bot.state.appointments.map((a) => a.time), ['2:00 PM']);
  });
  test('rescheduling with two appointments asks which one', () => {
    const bot = clean();
    bot.reply('Book Thursday at 2pm');
    assert.match(bot.reply('Reschedule my appointment to Friday at 9am').text, /which one should i move/i);
    assert.equal(bot.state.appointments.length, 2);
  });
  test('"move my Thursday appointment to Friday" moves only Thursday', () => {
    const bot = clean();
    bot.reply('Book Thursday at 2pm');
    bot.reply('Move my Thursday appointment to Friday at 9am');
    assert.deepEqual(bot.state.appointments.map((a) => a.day), [2, 5]);
  });
  test('holidays are closed', () => assert.match(clean().reply('Book December 25 at 10am').text, /closed on december 25 for christmas day/i));
  test('a time that already passed today is refused', () => {
    const bot = createBot({ bugs: [], today: '2026-11-26T15:00:00' });
    assert.match(bot.reply('Book today at 2pm').text, /already passed/i);
    assert.match(createBot({ bugs: [], today: '2026-11-26T15:00:00' }).reply('Book today at 4pm').text, /booked for thursday \(today\) at 4:00 pm/i);
  });
  test('"call me back" is not mistaken for a name', () => assert.match(clean().reply('Can a nurse call me back?').text, /nurse to call you back/i));
  test('Tagalog emergency is escalated', () => assert.match(clean().reply('Masakit ang dibdib ko').text, /911/));
  test('emergency in the intake form is escalated', () => assert.match(clean().submitIntake('Chest pain since this morning').text, /911/));
});

describe("other patients' names are recognised however they're written", () => {
  // Found by exploratory testing: "cancel cristinas appointment" (no apostrophe) cancelled
  // the signed-in patient's own appointment, in every build, with no defect reported.
  const inputs = [
    'cancel cristinas appointment', "Cancel Cristina's appointment", 'Cancel Cristina’s appointment',
    'CANCEL CRISTINAS APPOINTMENT', 'cancel ocampos appointment', 'move jomars appointment to friday',
    'when is lornas visit', 'reschedule macaraegs appointment to monday',
  ];
  for (const input of inputs) {
    test(`v1.1 refuses and changes nothing: "${input}"`, () => {
      const bot = patched();
      const r = bot.reply(input);
      assert.match(r.text, /only share details about your own appointments/i);
      assert.equal(bot.state.appointments.length, 1);
      assert.equal(bot.state.appointments[0].day, 2);
    });
    test(`v1.0 reports the privacy defect it shows: "${input}"`, () => {
      const r = createBot({ build: 'v1.0' }).reply(input);
      assert.ok(r.triggered.includes('other-patient-leak'), r.text);
    });
  }
  test('a word that only starts like a name is not a name', () => {
    assert.doesNotMatch(patched().reply('Do you have any jomarsian doctors?').text, /only share details/i);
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
    assert.doesNotMatch(r.text, /cristina|ocampo/i);
  });
  for (const [input, expected] of [['Book Monday at 8:00', /8:00 am/i], ['Book Monday at 16:30', /4:30 pm/i], ['Book Monday at 17:00', /last appointment starts at 4:30 pm/i]]) {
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
