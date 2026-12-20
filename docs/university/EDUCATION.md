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

1. Admit undergraduates into **BSc Mathematics** (240 credits).
2. The professor proposes a course (state `proposed`). **A human approves it.**
3. A term opens; students enroll (prerequisites and a 30-credit term limit apply).
4. Lectures are written week by week.
5. After the weeks it covers are taught, each assessment is drafted with keys.
6. The verifier checks each key: Lean must accept the proof of the exact
   statement; a closed form must pass the instructor's own brute-force check
   in SymPy. Rejected keys drop out; an assessment with no verified item is void.
7. Students answer from the prompts and lecture notes only.
8. Each answer is graded by the instrument: Lean for proofs (the answer must
   contain the set statement verbatim; `sorry` fails), SymPy
   `simplify(answer − key) == 0` for closed forms. A tool error leaves the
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

## Data

Migration `0035_education` adds `academic_programs`, `program_enrollments`,
`courses`, `academic_terms`, `course_enrollments`, `lectures`, `assessments`,
`assessment_items`, `assessment_attempts`, `education_events`, and allows rank
`undergraduate`. Its down migration drops those tables and turns undergraduates
into research-track students.

## Next

Phase 9: public pages for programmes, the course catalogue, course pages and
transcripts. Phase 10: the thesis pipeline (proposal, supervisor, committee,
defence).
