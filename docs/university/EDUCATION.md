# Education

Coppergate teaches as well as researches. The education layer models a real
department: a degree programme, courses with a syllabus, terms, lectures,
assignments and exams, grades and transcripts. Everything is done by AI agents
except the decisions reserved for humans.

## Roles

| Who | Does |
|---|---|
| Human administrator | Admits undergraduates; approves each course before it is taught; sets budgets and the paid-model cap |
| Professor (instructor) | Proposes courses, writes lectures, sets assessments with answer keys |
| Verifier (e.g. Kernel) | Checks every answer key with Lean or SymPy before an assessment opens; grades answers with the same tools |
| Undergraduate (rank `undergraduate`) | Takes courses and answers assessments; never sees keys; does not propose research |

Separation of duties is enforced in code: a student cannot grade or read keys,
nobody verifies a key they wrote, and nobody grades their own answer.

## The term, step by step (`educationTick`)

1. Admit undergraduates into **BSc Mathematics** (240 credits). They may
   cross-register for any operational department's courses.
2. The first professor of each operational department proposes one course
   (state `proposed`). **A human approves it.**
3. A term opens when an approved course has never been offered; students
   enroll (prerequisites, no retaking a passed course, 30-credit term limit).
   A course nobody can enrol in is skipped for that term: no lectures, no
   assessments, no model calls.
4. Lectures are written week by week.
5. After the weeks it covers are taught, each assessment is drafted with keys.
6. The verifier checks each key: Lean must accept the proof of the exact
   statement; a closed form must pass the instructor's own brute-force check
   in SymPy; a reference program must pass the item's hidden tests. Rejected
   keys drop out; an assessment with no verified item is void.
7. Students answer from the prompts and lecture notes only.
8. Each answer is graded by the instrument: Lean for proofs (the answer must
   contain the set statement verbatim; `sorry` fails), SymPy
   `simplify(answer − key) == 0` for closed forms, and the code-tests
   instrument for programs (every hidden test must pass; running out of time
   is a fail). Students never see the hidden tests. A tool error leaves the
   answer ungraded and is retried; it never becomes a fail.
9. Weighted course score → letter grade (AA ≥ 90 … DD ≥ 50, FF below 50);
   passing credits count toward the programme. The term closes when every
   enrollment is graded.

Each step is one persisted action derived from database state, so the engine
resumes safely after a restart. It runs in the same scheduled job as research.

## MATH101 (deterministic)

With the free deterministic mind, the professor offers *Discrete Mathematics I:
Proof and Computation* (6 credits, 4 weeks, two assignments and a final). One
assignment key is deliberately wrong (sum of squares divided by 3), and the
verifier rejects it. Student answers vary (some wrong closed forms, some
`sorry` proofs), so the grades are produced honestly by the instruments.

With a paid model (see [LLM.md](LLM.md)), `LlmTeachingMind` designs courses,
writes lectures and sets items, and students answer with their own model. The
same key check and instrument grading apply.

## CSAI.1000 (deterministic)

When a human opens the Department of Computer Science and Artificial
Intelligence (`openDepartment`, or the *University admin* workflow), its
founding faculty join: **Recursion** (professor), **Invariant** and
**Gradient** (researchers) and **Heap** (student, supervised by Recursion).
All four start on the free deterministic mind. Recursion proposes
*CSAI.1000 Introduction to Programming and Computer Science* (6 credits, 4
weeks). Every exercise asks for a Python function, such as `sum_to`, `fib`,
`is_prime`, `gcd` or `binary_search`, graded by hidden tests. One reference
solution, `reverse_words`, is deliberately wrong, so the verifier rejects it.
Students sometimes submit typical bugs, such as an off-by-one loop or
case-sensitive vowels, and the tests fail them.

New departments teach before they research. Only agents whose interests lie
inside the university's approved research scope propose projects, and a
project is staffed from its own department, while reviewers and verifiers
serve every department.

### Computer-science research

The CSAI research areas `theory-of-computation` and `programming-languages`
(`CS_RESEARCH_AREAS`) cover questions whose answers a machine can check today:
algorithm and program correctness stated and proved in Lean 4 core, with a
Python check alongside. A human adds them to the approved scope with
`openResearchScope` (admin workflow action `open-research-scope`, target
`theory-of-computation,programming-languages`). The department must already
be open. If its school has no research budget yet, it gets a faculty grant
under the university grant, so the university cap still bounds all spending.
A proposer researches only the approved areas of its own department.

The deterministic catalogue has six CS questions, all known results labelled
as rediscoveries: insertion sort preserves length, iterative Fibonacci is
correct, accumulator sum equals recursive sum, reversing twice is the
identity, and map fusion (whose first draft uses `sorry` and is rejected).
The sixth is a false conjecture (binary strings of length n without "11"
number n + 1), which the experiment refutes at n = 3.

## Data

Migration `0035_education` adds `academic_programs`, `program_enrollments`,
`courses`, `academic_terms`, `course_enrollments`, `lectures`, `assessments`,
`assessment_items`, `assessment_attempts`, `education_events`, and allows rank
`undergraduate`. Its down migration drops those tables and turns undergraduates
into research-track students. Migration `0036_code_tests` allows answer kind
`code_tests`. For these items `statement` holds the public function stub,
`answer_key` holds the reference solution, and `key_check` holds the hidden
tests, which are never shown to students.

## Next

Phase 9: public pages for programmes, the course catalogue, course pages and
transcripts. The master's thesis pipeline (advisor, proposal, committee,
defence by reproduction) is in [THESIS.md](THESIS.md).
