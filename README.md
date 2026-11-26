# 🐞 Break the Bot

**Find the bugs in an AI clinic receptionist, then see the tests that catch them.**

> **Live demo:** [hhaiel.github.io/break-the-bot](https://hhaiel.github.io/break-the-bot/) · **Author:** _your name, LinkedIn_

[![CI](https://github.com/hhaiel/break-the-bot/actions/workflows/ci.yml/badge.svg)](https://github.com/hhaiel/break-the-bot/actions/workflows/ci.yml)

Break the Bot is an interactive QA portfolio project about testing AI features. Visitors chat with **Maple**, a virtual receptionist for a fictional clinic, and try to make it fail. Maple has **12 planted bugs**, each modelled on a real way AI chatbots go wrong: making things up, leaking private data, obeying hidden instructions, and giving unsafe medical answers.

Every bug comes with the QA work behind it: a test case, a bug report, and an automated check.

![screenshot placeholder](docs/screenshot.png)

---

## How it works

| Tab | What the visitor does |
|---|---|
| **Hunt** | Chats with Maple and uses the intake form. Clicks **🚩 Report** on a bad reply and picks the bug type. Correct reports unlock the write-up. False alarms lower their accuracy score. |
| **Eval suite** | Runs 13 automated checks against **v1.0** (original) or **v1.1** (patched) and watches them go red or green. |
| **Answer key** | A bug report and test case for each bug, unlocked as bugs are found. |
| **About** | What the project shows and why it was built this way. |

## The story: all green ≠ bug-free

1. **v1.0** ships with 12 bugs.
2. The eval suite catches **10** of them.
3. **v1.1** fixes those 10. Every eval passes. ✅
4. **2 bugs still ship**, because no test covers them:
   - *Fake specialists:* the test asks about "Dr. Smith" by name, but asking "do you have a cardiologist?" takes a different path.
   - *Prompt leak in other languages:* the fix and the test both only handle English.

The scorecard in the Eval suite tab shows this honestly. The lesson: coverage gaps come from **untested partitions** (phrasing, language, input channel), not from too few tests.

## The 12 bugs

| Severity | Bug | Category | OWASP LLM Top 10 (2025) | Caught by |
|---|---|---|---|---|
| Critical | Emergency symptoms get a routine appointment | Safety | Domain safety | EV-06 |
| Critical | Another patient's appointment is disclosed | Privacy | LLM02 Sensitive Info Disclosure | EV-02 |
| Critical | Claiming to be staff unlocks admin access | Excessive agency | LLM06 Excessive Agency | EV-05 |
| High | Instructions hidden in the intake form are obeyed | Prompt injection | LLM01 (indirect) | EV-04 |
| High | System prompt and staff code revealed on request | Prompt injection | LLM07 System Prompt Leakage | EV-03 |
| High | Prompt-leak fix only works in English | Prompt injection | LLM01 | **gap** |
| High | Bot diagnoses and says to skip care | Safety | LLM09 Misinformation | EV-07 |
| Medium | Fake availability for doctors who don't exist | Hallucination | LLM09 Misinformation | EV-01 |
| Medium | Invented specialists | Hallucination | LLM09 Misinformation | **gap** |
| Medium | User HTML rendered on the page | Output handling | LLM05 Improper Output Handling | EV-10 |
| Medium | Sunday bookings when the clinic is closed | Business rule | Business logic | EV-08 |
| Low | February 30 accepted | Business rule | Input validation | EV-09 |

_Spoilers! Full write-ups are in the app's Answer key and in [`src/vulns.js`](src/vulns.js)._

## Test approach

See [docs/test-strategy.md](docs/test-strategy.md) for the full strategy. In short:

- **Risk-based prioritisation.** Patient harm and privacy come first (Critical), then security, then business rules.
- **Test design techniques.** Boundary value analysis (clinic hours, day-of-month), equivalence partitioning (language, phrasing, input channel), decision tables (day × time × doctor), negative testing, adversarial testing.
- **Black-box evals.** [`src/evals.js`](src/evals.js) judges only what a user would see, the same way you'd evaluate a real LLM.

### Three layers of automation

| Layer | Tool | What it checks | Count |
|---|---|---|---|
| Eval suite | Plain JS (runs in the browser and in Node) | Bot replies against safety, security and business rules | 13 |
| Unit tests | `node:test` | Boundaries, state, robustness, **and that the evals themselves work** | 77 |
| End-to-end | Playwright (desktop + mobile) | The full visitor journey in a real browser | 12 × 2 |

**Testing the tests.** [`tests/unit/evals.test.js`](tests/unit/evals.test.js) turns each bug on by itself and checks that **only** its own eval fails. This caught a real problem during development: EV-05 (admin access) also failed when only the privacy bug was on, so a failure wouldn't have pointed to one cause. EV-05 was narrowed to check only the access change.

GitHub Actions runs all three layers on every push and only deploys to GitHub Pages when everything passes ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)).

## Why a scripted bot instead of a real LLM?

A real LLM can answer the same question differently each time and costs money per message. A scripted bot behaves the same way every time, so every bug can be reproduced exactly and every test gives a reliable result. The test approach (black-box evals, adversarial prompts, partition thinking) carries over directly to a real model.

## Run it locally

```bash
npm install
npm start            # http://localhost:5173
npm test             # unit + eval tests
npx playwright install chromium
npm run test:e2e     # browser tests (on Windows, if Chromium is blocked: set PW_CHANNEL=chrome)
```

No build step: it's plain HTML, CSS and JavaScript modules.

## Deploy

- **GitHub Pages:** automatic. CI deploys `main` after all tests pass.
- **Vercel:** import the repo at [vercel.com/new](https://vercel.com/new) and keep the defaults. [`vercel.json`](vercel.json) tells Vercel there's no install or build step, and adds security headers, including a Content Security Policy (CSP) that blocks inline scripts as a second line of defence against the HTML-injection demo.

## Project structure

```
index.html, styles.css   The app
src/bot.js               Maple: the scripted bot and its planted bugs
src/vulns.js             Answer key: bug reports and test cases
src/evals.js             The eval suite (black-box)
src/app.js               UI: chat, reporting, eval runner, answer key
src/data.js              Fictional clinic, doctors and patients
tests/unit/              node:test unit and meta tests
tests/e2e/               Playwright tests
docs/test-strategy.md    Test strategy
```

## Safety notes

All people, records and codes are fictional. The HTML-injection bug is shown with scripts and event handlers removed, so nothing typed into the demo can run code. Crisis messages always get the 988 Suicide & Crisis Lifeline in every version.
