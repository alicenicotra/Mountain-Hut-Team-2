# Sprint 4 Retrospective - Team 02

## 1. Process Measures

### 1.1 Macro Statistics

- Number of stories committed vs done: **5** committed, **5** done.
- Total points committed vs done: **28** committed, **28** done.
- Number of hours planned vs spent (as a team): **96h 00m** planned, **88h 55m** spent.

Our DoD (Definition of Done):

1. All acceptance criteria (including any PO clarifications) satisfied.
2. Code present on GitHub and merged into `dev`.
3. Code review completed.
4. Unit Tests passing.
5. Integration Tests passing.
6. End-to-End tests performed and passing.
7. CI pipeline passing (build, lint, and static analysis checks).

### 1.2 Detailed Statistics

| Story   | # Tasks | Points | Hours est. | Hours actual |
| :------ | :------ | :----- | :--------- | :----------- |
| **#0**  | 17      | -      | 44h 45m    | 42h 25m      |
| **#13** | 6       | 8      | 10h 00m    | 9h 30m       |
| **#14** | 7       | 3      | 9h 30m     | 8h 15m       |
| **#15** | 6       | 2      | 7h 45m     | 6h 50m       |
| **#16** | 9       | 13     | 15h 00m    | 13h 30m      |
| **#25** | 6       | 2      | 9h 00m     | 8h 25m       |

#### 1.2.1 Hours per Task (Average, Standard Deviation)

| Member          | Time (min) | # Tasks | Average | StDev  |
| :-------------- | :--------- | :------ | :------ | :----- |
| Alice Nicotra   | 920        | 13      | 1h 11m  | 0h 44m |
| Davide Giordano | 980        | 12      | 1h 22m  | 0h 46m |
| Elif Guney      | 950        | 15      | 1h 03m  | 0h 38m |
| Eren Altuntas   | 750        | 13      | 0h 58m  | 0h 18m |
| Giacomo Viviano | 860        | 13      | 1h 06m  | 0h 35m |
| Leonardo Miani  | 875        | 13      | 1h 07m  | 0h 35m |

#### 1.2.2 Total task estimation error ratio

$$
    \frac{\sum_i \text{estimation}_{\text{task}_i}}{\sum_i \text{spent}_{\text{task}_i}} - 1 = \frac{\text{96h 00m}}{\text{88h 55m}} - 1 = 0.080
$$

#### 1.2.3 Absolute relative task estimation error

$$
    \frac{1}{n} \sum_{i=1}^{n} \left| \frac{\text{spent}_{\text{task}_i}}{\text{estimation}_{\text{task}_i}} - 1 \right| = \frac{1}{51} \sum_{i=1}^{51} \left| \frac{\text{spent}_{\text{task}_i}}{\text{estimation}_{\text{task}_i}} - 1 \right| = 0.180
$$

## 2. Quality Measures

### 2.1 Unit Testing

- Total hours estimated: 6h 00m
- Total hours spent: 6h 15m
- Number of automated unit test cases: 1331 (456 backend, 875 frontend)
- Coverage:
  - Backend (unit and integration tests): 95.91% statements, 92.93% branches, 92.84% functions, 96.35% lines.
  - Frontend (unit tests): 96.72% statements, 92.47% branches, 96.38% functions, 97.65% lines.

### 2.2 Integration Testing

- Total hours estimated: 7h 30m
- Total hours spent: 6h 25m

### 2.3 E2E Testing

- Total hours estimated: 7h 30m
- Total hours spent: 7h 00m

### 2.4 Code Review

- Total hours estimated: 10h 00m
- Total hours spent: 8h 20m

### 2.5 Technical Debt Management

**Strategy adopted:** We continued with the same SonarCloud-driven approach adopted in Sprint 3, addressing newly flagged security and maintainability issues (including Dockerfile hardening). In addition, we dedicated extra refactoring effort across both backend and frontend to reduce code duplication, lowering it from **3.9%** to **2.5%**.

**SonarQube snapshot (overall code):**
- **Open/Confirmed issues:** 4 total
- **Security:** Rating **B** — 2 open issues (100% Low, −83.3%), 14 closed in the last 30 days
- **Security Hotspots:** Rating **A** — 0 open hotspots
- **Reliability:** Rating **A** — 2 open issues (100% Medium), 3 closed in the last 30 days
- **Maintainability:** Rating **A** — 2 open issues
- **Duplications:** 3.9% prior to final merge (reduced to 2.5% after Sprint 4 refactoring)

- Total hours estimated at sprint planning: 4h 50m
- Total hours spent: 5h 30m

## 3. Assessment

### 3.1 Estimation Errors

> What caused your errors in estimation (if any)?

For the user stories, our estimates were fairly accurate and slightly conservative: knowing the project better made sprint planning faster, and our simpler workflow, plus reusing earlier solutions reduced integration and review time.

Most of our estimation errors came from general improvement and cleanup tasks (such as usability polish, reducing duplication, speeding up tests, and reaching the coverage target), which had a broader, less predictable scope across the whole application and generally took longer than we anticipated.

### 3.2 Lessons Learned

> What lessons did you learn (both positive and negative) in this sprint?

Adopting the new branching workflow made the overall process much smoother, resulting in fewer merge conflicts and easier, more manageable reviews.

Reviewing each pull request as soon as it was ready—rather than waiting to do one large review at the end of a story—kept feedback focused and prevented last-minute bottlenecks.


### 3.3 Improvement Goals

#### 3.3.1 Achieved

> Which improvement goals set in the previous retrospective were you able to achieve?

We successfully adopted the simpler branching and incremental code review workflow planned in the previous retrospective, and found a branch management setup that truly works for our team. If we were to continue with additional sprints, everyone would feel comfortable keeping this workflow in place.


Lastly, for the first time, we completed sprint planning and preparation in less time than estimated.

#### 3.3.2 Not Achieved

> Which ones you were not able to achieve? Why?

While we met our main workflow goals, we still could have wrapped up some tasks earlier in the sprint instead of leaving the final stories and wrap-up work close to the deadline.

Also, some pull requests still stayed open longer than anticipated and could have been reviewed and closed earlier. Although we handled this much better than in previous sprints, there is still room for improvement in closing PRs more promptly.


#### 3.3.3 For the next sprint

> Improvement goals for the next sprint and how to achieve them (technical tasks, team coordination, etc.)

If there were a next sprint, we would keep the current branching and review workflow—since it proved to work well for the team—while focusing on reviewing and closing open pull requests more promptly.


### 3.4 Thing we're proud of as a team

> One thing you are proud of as a Team!!

We are proud that we delivered all 28 committed story points—our highest completed total alongside Sprint 1, and a big step up from Sprint 3—while keeping statement and line coverage above 95% on both backend and frontend.

