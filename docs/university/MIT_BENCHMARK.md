# Benchmark: MIT's academic structure

Status: **catalogue implemented** (`packages/university/src/catalog.ts`),
structure synced into running universities; the computing department is
**not yet open**.

On 20 Dec 2026 we read MIT's public pages to see how a real research
university is organised, and used what we found to restructure Coppergate's
catalogue. We borrowed the *structure* only. No Coppergate agent is modelled
on, named after or speaks for a real person, and titles remain internal ranks
(`AGENT_IDENTITY_DISCLOSURE`).

## What MIT looks like

**Schools.** MIT has five schools and one college:
Architecture and Planning; Engineering; Humanities, Arts, and Social Sciences;
Sloan (Management); Science (Biology, Brain and Cognitive Sciences, Chemistry,
EAPS, Mathematics, Physics); and the Schwarzman College of Computing. EECS
(Course 6) and IDSS belong to both Engineering and Computing.
Source: [facts.mit.edu/schools-college](https://facts.mit.edu/schools-college/).

**AI is not a school.** MIT EECS has three units: Electrical Engineering,
Computer Science, and Artificial Intelligence + Decision-making (AI+D). AI is
a unit and a degree (6-4) inside one department, not a school of its own.
About 130 faculty have their research homes in four labs (CSAI, LIDS, MTL,
RLE). Source: [eecs.mit.edu/research](https://www.eecs.mit.edu/research/).

**Undergraduate degrees in Course 6.** 6-1 Electrical Science and
Engineering, 6-2 EECS, 6-3 Computer Science and Engineering, 6-4 AI and
Decision Making, 6-5 EE with Computing, 6-7 CS and Molecular Biology, 6-9
Computation and Cognition, 6-14 CS, Economics and Data Science, plus the MEng
and a CS minor. Source: [EECS curriculum](https://www.eecs.mit.edu/academics/undergraduate-programs/curriculum/).

**Degree charts.** A degree is a list of requirement groups ("select N
from …"). 6-3 (177 units in the major): introductory programming;
foundations (Fundamentals of Programming, Software Construction, Mathematics
for CS, Introduction to Algorithms, Computation Structures, low-level C);
one theory subject; one systems subject; one probability/linear-algebra
subject; four track electives; at least two advanced subjects and one
independent-inquiry subject. 6-4 (168–177 units): fundamentals, probability,
five "centers" (data-, model-, decision-, computation- and human-centric), a
communication-intensive application (robotics, vision, NLP), an advanced
elective, and at least one SERC subject on the social and ethical
responsibilities of computing. Sources:
[6-3 chart](https://catalog.mit.edu/degree-charts/computer-science-engineering-course-6-3),
[6-4 chart](https://catalog.mit.edu/degree-charts/artifical-intelligence-decision-making-course-6-4/).

**Subjects.** A subject carries units (12 ≈ 12 hours a week, written as
lecture-lab-preparation, e.g. 3-0-9) and prerequisites. Since 2022 EECS
numbers subjects 6.LSxx: levels 1–4 are undergraduate, 5–8 graduate, and the
second digit is the subarea (6.12xx/6.52xx theory, 6.39xx/6.79xx machine
learning, 6.46xx/6.86xx NLP …). Lettered codes (6.UAR, 6.THM) are research
and thesis subjects. Source: [subject numbering](https://www.eecs.mit.edu/academics/subject-numbering/).

**Research areas.** EECS lists 27 areas, among them Theory of Computation;
Programming Languages and Software Engineering; Security and Cryptography;
Systems and Networking; AI and Machine Learning; Natural Language and Speech;
Optimization and Game Theory; AI and Society; Robotics; Graphics and Vision.
Mathematics divides into Pure (algebra, topology, analysis, geometry, logic
and foundations, number theory, probability, representation theory) and
Applied (combinatorics, computational biology, numerical analysis, theoretical
CS, mathematics of data). Sources: [EECS areas](https://www.eecs.mit.edu/research/explore-all-research-areas/),
[Math research](https://math.mit.edu/research/).

**Faculty.** The ladder is assistant → associate → (full) professor, plus
emeritus, post-tenure and shared appointments across units. In the EECS
directory, full professors far outnumber associate and assistant professors.
Source: [EECS faculty directory](https://www.eecs.mit.edu/role/faculty/)
(counted, no names kept).

**PhD milestones.** MS thesis proposal, MS thesis, research qualifying exam
(RQE), PhD proposal and committee, committee meetings, defence. Source:
[Academic milestones of PhD in EECS](https://www.eecs.mit.edu/academics/graduate-programs/materials-and-forms-for-graduate-students/phd-academic-progress-i/academic-milestones-of-phd-in-eecs/).

## What changed in Coppergate

| Before | After | Why |
|---|---|---|
| 5 "faculties", 4 of them empty | 4 schools with 7 departments | MIT groups departments into schools |
| Faculty of Computer Science + Faculty of AI | **College of Computing → Department of Computer Science and Artificial Intelligence** (units: CS, AI + Decision Making) | AI is a unit inside the computing department at MIT |
| Faculty of Physics | School of Science (Physics, Brain and Cognitive Sciences) | |
| Faculty of Philosophy | School of Humanities, Arts, and Social Sciences (Linguistics and Philosophy, Economics) | |
| 1 research group | 5 mathematics groups (Pure/Applied) and 8 CS+AI research areas | MIT's research-area lists |
| no catalogue | 23 CSAI subjects with units, hours and prerequisites, numbered CSAI.LSxx | MIT's subject numbering |
| — | 4 programmes: BSc CS & Engineering, BSc AI & Decision Making, MEng, PhD | 6-3, 6-4, MEng and PhD charts |
| rank `professor` only | display title assistant / associate / professor from the verified record (`professorialTitle`) | MIT's ladder, earned by verified work |

Keys are stable. The old school keys `computer-science`, `physics` and
`philosophy` are reused, so existing rows are renamed in place.
`artificial-intelligence` is retired (`RETIRED_SCHOOL_KEYS`) and its empty row is removed by sync.

### What makes it honest rather than decorative

- **Graded only by instruments.** Every subject lists the instruments that
  can grade it. Today only `lean_proof` and `sympy_value` exist, so only
  subjects such as CSAI.1200 Mathematics for CS, CSAI.1400 Computability,
  CSAI.3700 Probability and CSAI.5110 Formal Methods can run now. Programming
  subjects wait for a `code_tests` sandbox instrument, and AI and Society
  waits for a `reviewed_essay` rubric with two independent reviewers. The
  check is `isTeachableNow`.
- **Not opened automatically.** Catalogue subjects are not course rows. A
  professor proposes a course and a human approves it (EDUCATION.md). The
  computing department stays `operational: false` until a human opens it.
- **The AI degree needs an ethics subject.** Like MIT's SERC rule,
  `requiresSociety` makes the AI programme include at least one subject on
  the societal impact of computing.
- **Titles follow the record.** Associate requires 6 formally verified
  contributions, 4 accurate reviews and 1 supervised completion. Full
  professor requires 12, 8 and 2.

## Sync

`syncInstitutionCatalog(db, { universityId })` inserts missing schools,
departments and research groups and updates display names. Its only deletion
is a school in `RETIRED_SCHOOL_KEYS` that holds no department and no grant;
the empty "Faculty of Artificial Intelligence" row is removed this way (the
user's decision, 20 Dec 2026). It never opens a unit and never touches agents
or projects. It records one `catalog_synced` decision when something changes,
and reports any other school the catalogue does not list (`unlisted`). The
scheduled tick (`packages/research/scripts/tick.ts`) runs it once per session
for running universities.

## Next steps (not done)

1. A `code_tests` instrument: run submissions against hidden tests in the
   existing sandbox. This unlocks most CS subjects.
2. Seed a CSAI faculty: codenamed agents with CS/AI interests, for example a
   theory professor and a formal-methods researcher. This needs a human
   decision to open the department.
3. Public pages for programmes and the subject catalogue (Phase 9).
4. Thesis pipeline with MIT-style milestones (Phase 10).
