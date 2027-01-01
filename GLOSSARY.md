# Game Eye inspections

Game Eye compares local test sessions for the same game.

## Language

**Scenario** — An ordered sequence of actions and checkpoints, replayed at each selected screen size.

**Checkpoint** — A named point in a scenario where Game Eye examines a screen and records evidence.

**Baseline** — The completed session selected as the visual reference for later runs.

**Finding** — An observed problem tied to a check and its subject. A visual change on its own is a difference to review.

**Unverified** — A check or earlier finding for which the current run lacks enough evidence.

**Plan** — A local JSON file naming the modules to run, the evidence to inspect and the release criteria.

**Release check** — A condition that can fail the inspection. Passing records the result for that workload and never publishes a build.

**Disposable project** — A test copy with synthetic data and no production services, real saves, wallets or accounts.

**Live session** — A running development game or editor publishing fresh measurements under a unique session ID.

**Receipt** — A local record of checks and their outcomes for one specific package or repair.

**Rule pack** — A versioned set of checks against observed game state. A plan can load data packs without executing extension code.

**Mneme** — Game Eye's local memory for one project and profile. It keeps observations, learned appearances, interaction results and decisions between sessions.

**Landmark** — A location measured by a game adapter and associated with a stable world ID. It remains an estimate on the next visit until observed again.

**Prior** — An earlier result used to make a prediction that the current session can test.

**Replay archive** — A compressed recording with the observations and references needed to reconstruct the report without replaying actions in the game.
