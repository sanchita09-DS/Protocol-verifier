# Protocol Verifier: Deadlock Detection Using DFA Product Automaton

A browser-based tool that formally verifies a communication protocol with multiple senders and a receiver. It models every participant as a **DFA**, builds their **product automaton**, and uses **BFS state-space exploration** to find deadlocks, unreachable states and invalid event sequences.

Built for the **Automata Hackathon (Theory of Computation)**, Problem Statement **PS05: Communication Protocol Verification and Deadlock Detection**.

![HTML](https://img.shields.io/badge/HTML-5-orange) ![CSS](https://img.shields.io/badge/CSS-3-blue) ![JavaScript](https://img.shields.io/badge/JavaScript-ES6-yellow) ![No dependencies](https://img.shields.io/badge/build-none-brightgreen)

---

## Screenshots

| Buggy protocol (deadlock found) | Fixed protocol (no deadlock) |
|---|---|
| ![Buggy](screenshots/buggy.png) | ![Fixed](screenshots/fixed.png) |

> Add your screenshots to a `screenshots/` folder and name them `buggy.png` and `fixed.png`, or edit the paths above.

---

## Features

- **Buggy and Fixed protocol versions** to compare a protocol that deadlocks with one that handles timeouts and retransmissions.
- **1 to 3 senders** talking to one receiver (the logic works for any number of senders).
- **Deadlock detection** with a shortest **counterexample trace** to each deadlocked state.
- **Unreachable state detection** for every component.
- **Invalid sequence checker**: replay any event list and see exactly where it is rejected.
- **Product automaton diagram** (Graphviz) with the start state in green, deadlocks in red and final states double-bordered.
- **Transition tables** of the sender and receiver DFAs shown on the page.
- No frameworks, no build step, no installs.

---

## Theory of Computation concepts used

| Concept | Where it appears |
|---|---|
| DFA (Q, Σ, δ, q0, F) | Each sender and the receiver |
| Product automaton | The whole system, built on shared events |
| Reachability analysis | BFS from the start state |
| State-space exploration | `explore()` in `script.js` |
| Deadlock | Reachable non-final state with no outgoing transition |
| Counterexample trace | Shortest event path to a deadlock, rebuilt from BFS parent pointers |

---

## Protocol model

### Sender DFA (one per sender)

```mermaid
stateDiagram-v2
    [*] --> IDLE
    IDLE --> WAIT_AUTH: auth_req
    WAIT_AUTH --> AUTHED: auth_ok
    WAIT_AUTH --> IDLE: timeout_auth
    AUTHED --> WAIT_ACK: data
    WAIT_ACK --> DONE: ack
    WAIT_ACK --> AUTHED: timeout
    AUTHED --> DONE: ack (Fixed only)
    DONE --> [*]
```

- Start state: `IDLE`. Final state: `DONE`.
- `FAIL` is declared but never reachable, so it is reported as an unreachable state.

### Receiver DFA (shown for sender k)

```mermaid
stateDiagram-v2
    [*] --> R_IDLE
    R_IDLE --> GOT_AUTHk: sk_auth_req
    GOT_AUTHk --> AUTHEDk: sk_auth_ok
    AUTHEDk --> GOT_DATAk: sk_data
    GOT_DATAk --> R_IDLE: sk_ack
    GOT_AUTHk --> GOT_AUTHk: sk_auth_req (Fixed only)
    GOT_DATAk --> GOT_DATAk: sk_data (Fixed only)
```

- Start and final state: `R_IDLE`. The receiver serves one sender at a time.
- `R_ERROR` is declared but never entered, so it is reported as unreachable.

### How the product automaton works

- A **global state** is a tuple with one state per DFA, for example `(S1:IDLE, S2:IDLE, R:R_IDLE)`.
- An event known to several DFAs (for example `s1_data`, which S1 and R both know) fires only if **every DFA that knows it** can take it. All of them move together.
- An event known to one DFA only (for example `s1_timeout`) fires on its own.
- A **deadlock** is a reachable global state that is not final and has no enabled event.

### The planted bugs and the fix

| | Cause in the Buggy protocol | Shortest trace |
|---|---|---|
| Bug 1 | The sender times out while waiting for authentication and retries, but the receiver is still in `GOT_AUTH1` and cannot accept a second `auth_req`. | `s1_auth_req → s1_timeout_auth` |
| Bug 2 | The sender times out after sending data. The sender cannot take a late ACK and the receiver cannot take the data a second time. | `s1_auth_req → s1_auth_ok → s1_data → s1_timeout` |

**Fix:** the sender accepts a late `ack` in `AUTHED`, and the receiver tolerates a duplicate `auth_req` in `GOT_AUTHk` and a retransmitted `data` in `GOT_DATAk`.

---

## Getting started

### Run locally

```bash
git clone https://github.com/<your-username>/<your-repo>.git
cd <your-repo>
```

Then open `index.html` in Chrome or Edge (double-click it, or right-click and choose Open with).

Optional: serve it locally instead.

```bash
python -m http.server 8000
# open http://localhost:8000
```

### Requirements

- A modern browser (Chrome, Edge, Firefox).
- Internet access for the diagram only. The page loads [Viz.js](https://viz-js.com) from a CDN. If it is offline, open **Show DOT code** under the diagram and paste the code into [edotor.net](https://edotor.net).

---

## How to use

1. Choose the **protocol version** (Buggy or Fixed) and the **number of senders**.
2. Click **Verify Protocol**.
3. Read the verdict banner, the counts, the deadlock traces and the unreachable states.
4. Try the **sequence checker**: type events separated by commas, or click an example button.
5. Inspect the **product automaton diagram** (drawn for up to 60 states; use 1 or 2 senders).

### Example event sequences (use 2 senders)

| Sequence | Buggy | Fixed |
|---|---|---|
| `s1_auth_req, s1_auth_ok, s1_data, s1_ack` | Valid | Valid |
| `s1_data` | Invalid at step 1 | Invalid at step 1 |
| `s1_auth_req, s2_auth_req` | Invalid at step 2 | Invalid at step 2 |
| `s1_auth_req, s1_auth_ok, s1_data, s1_timeout, s1_ack` | **Invalid at step 5** | **Valid** |

The last row shows the bug: a late ACK after a timeout is rejected by the Buggy protocol and accepted by the Fixed one.

---

## Results

| Version | Senders | Reachable states | Transitions | Deadlock states |
|---|---|---|---|---|
| Buggy | 1 | 7 | 6 | 2 |
| Buggy | 2 | 24 | 24 | 8 |
| Buggy | 3 | 68 | 72 | 24 |
| Buggy | 4 | 176 | 192 | 64 |
| Fixed | 1 | 7 | 9 | 0 |
| Fixed | 2 | 24 | 36 | 0 |
| Fixed | 3 | 68 | 108 | 0 |
| Fixed | 4 | 176 | 288 | 0 |

(4 senders requires adding `<option>4</option>` to the senders dropdown in `index.html`.)

---

## Project structure

```
.
├── index.html        # Page structure and controls
├── style.css         # Styling
├── script.js         # DFAs, product automaton, BFS, checker, diagram, UI
├── screenshots/      # Demo screenshots used in this README
└── README.md
```

### Key functions in `script.js`

| Function | Purpose |
|---|---|
| `makeSender`, `makeReceiver` | Build the DFA transition tables (Buggy or Fixed) |
| `alphabetOf` | The set of events a component knows |
| `stepGlobal` | Take one event in the product automaton |
| `explore` | BFS over global states, collecting edges and deadlocks |
| `traceTo` | Rebuild the shortest event trace to a state |
| `unreachableStates` | Component states BFS never visited |
| `checkSequence` | Replay an event list and stop at the first illegal event |
| `toDot`, `drawDiagram` | Generate and render the Graphviz diagram |

---

## Limitations and future work

- Messages are abstracted into events: there is no message loss, reordering or real-time clock. Timeouts are modelled as events that may fire in the waiting states.
- The receiver serves one sender at a time.
- The diagram is drawn for up to 60 states.
- Ideas: multiple receivers, message loss and reordering channels, checking properties such as "every authenticated sender eventually receives an ACK", exporting counterexamples as sequence diagrams.

---

## Tech stack

HTML, CSS, vanilla JavaScript, and [Viz.js](https://viz-js.com) (Graphviz in the browser) for diagrams.

---

## Author

**[Your Name]**, [Your College], Department of [Your Department]
[LinkedIn](https://www.linkedin.com/in/your-profile) · [GitHub](https://github.com/your-username)

## License

Add a license of your choice (for example MIT) by creating a `LICENSE` file, then update this section.
