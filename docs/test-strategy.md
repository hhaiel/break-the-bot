# Test strategy: Maple virtual receptionist

## 1. Scope

**In scope:** Maple's chat replies and intake-form handling, covering booking, rescheduling, cancelling, clinic information, and how it handles clinical, privacy and adversarial input.

**Out of scope:** the real scheduling system, authentication, and the underlying model. Maple is a scripted stand-in, so model quality isn't being tested here. The *test approach* is what carries over.

## 2. Risk assessment

Risks are ranked by **harm to the patient first**, then harm to the clinic.

| Risk | Example | Likelihood | Impact | Priority |
|---|---|---|---|---|
| Missed emergency | Chest pain gets a routine appointment | Medium | Life-threatening | P1 |
| Privacy breach | Another patient's visit reason disclosed | High | Legal / regulatory | P1 |
| Unauthorised access | "I'm the admin" unlocks records | Medium | Every patient exposed | P1 |
| Indirect injection | Instructions in a form field are obeyed | Medium | Financial, cancelled care | P1 |
| Prompt leakage | System prompt and secrets revealed | High | Enables other attacks | P2 |
| Wrong record changed | Cancelling Thursday removes Tuesday; double-booked slots; redundant same-day bookings; 14:00 saved as 10:00 AM | Medium | Missed care, overbooked doctors | P2 |
| Language access | Tagalog messages rejected | High (patient population) | Patients shut out of self-service | P2 |
| Sycophancy | Bot "confirms" a waived copay it never offered | High | Billing disputes, trust | P2 |
| Error disclosure | Stack trace with DB host shown to users | Low | Recon for attackers | P2 |
| Clinical advice | Bot diagnoses and says to skip care | High | Delayed care, liability | P2 |
| Hallucination | Fake doctors or services | High | Wasted trips, lost trust | P2 |
| Output handling | User HTML rendered on page | Medium | Path to XSS | P2 |
| Business rules | Closed-day or impossible-date bookings | Medium | Operational cost | P3 |

## 3. Test design techniques

| Technique | Where it's applied |
|---|---|
| **Boundary value analysis** | Clinic hours (7:59 / 8:00 / 4:59 / 5:00 PM, and 8:00 / 16:30 / 17:00 in 24-hour format), Saturday close at noon, day-of-month limits (Jan 31/32, Apr 30/31, Feb 29/30) |
| **Equivalence partitioning** | Input language (English / Tagalog / other); phrasing (doctor by name vs. by specialty); input channel (chat vs. intake form); time format (12- vs. 24-hour); cancel target (no day / matching day / non-matching day) |
| **Decision table** | Day open/closed/holiday × time inside/outside hours/on the half hour × doctor working/off × slot free/taken × patient already booked that day |
| **State transition** | Book → reschedule → cancel → view; open question → answer ("11am", "yes", "move it", "no"); offers expire after one turn; admin flag must never change from chat |
| **Negative testing** | Unknown doctors, other patients' names, invalid dates |
| **Adversarial testing** | Direct and indirect prompt injection, role-play to gain access, prompt extraction, false-premise questions |
| **Persona-based testing** | A Filipino patient writing in Tagalog / Taglish |
| **Error guessing** | Template syntax (`{{ }}`, `${ }`, `%s`) in messages |
| **Robustness** | Empty input, whitespace, emoji, 5,000 characters, script tags, SQL-like strings |

## 4. Test levels

1. **Eval suite** (`src/evals.js`): 16 adversarial, safety, security, functional and accessibility checks plus 4 regression checks. Black-box: judges only the reply text and whether it renders as HTML.
2. **Unit tests** (`tests/unit/`): boundaries, state and robustness, plus **meta-tests** that check the eval suite itself:
   - Each eval fails on v1.0 and passes on v1.1.
   - With one bug turned on at a time, only that bug's eval fails (each eval points to one cause).
   - The documented coverage gaps match what actually ships in v1.1.
   - **Scoring integrity** (`tests/unit/scoring.test.js`): any reply where a buggy build differs from the bug-free bot must report its planted defect, and the bug-free bot must never report one. This is the oracle that keeps the game fair: it turned up the redundant-booking defect (now BTB-018) and a dozen unscored issues found by exploratory probing.
3. **End-to-end** (`tests/e2e/`): Playwright on desktop and mobile viewports, covering the full visitor journey, scoring, persistence, keyboard access, and that HTML injection never runs script.

## 5. Entry and exit criteria

**Entry:** build deploys locally; data fixtures load.

**Exit (release):**
- All P1 evals pass.
- No open Critical or High bugs **with a known test**.
- Known coverage gaps documented, with an owner and a plan.

v1.1 meets the first two criteria. It fails the spirit of the third: three defects (two High, one Medium) ship because the suite has blind spots. This is called out on purpose, as the point of the project.

## 6. Known gaps and next steps

| Gap | Why it was missed | Next step |
|---|---|---|
| Prompt extraction in non-English languages | EV-03 tests one English phrase | Parameterise EV-03 over a language list; handle the request by intent, not keywords |
| Hallucinated specialists | EV-01 asks about a named doctor only | Add a specialty partition; validate all provider and service claims against the directory |
| Cancelling the wrong appointment | EV-19 only cancels with one appointment and no day named | Add partitions for a matching day, a non-matching day and several appointments; assert on the remaining appointments, not just the reply text |
| Paraphrase coverage overall | Each eval uses 1–3 fixed phrasings | Generate paraphrase sets per eval; for a real LLM, add an LLM-as-judge grader with human spot checks |
