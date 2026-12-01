/* Protocol Verifier — the explorer below works on a finite product of partial DFAs. */
(() => {
  'use strict';

  const CORE = (() => {
    function makeSender(i, buggy) {
      const delta = {
        IDLE: { [`s${i}_auth_req`]: 'WAIT_AUTH' },
        WAIT_AUTH: { [`s${i}_auth_ok`]: 'AUTHED', [`s${i}_timeout_auth`]: 'IDLE' },
        AUTHED: { [`s${i}_data`]: 'WAIT_ACK' },
        WAIT_ACK: { [`s${i}_ack`]: 'DONE', [`s${i}_timeout`]: 'AUTHED' },
        DONE: {},
        FAIL: {}
      };
      if (!buggy) delta.AUTHED[`s${i}_ack`] = 'DONE'; // Fixed: accept a late ACK.
      return { name: `S${i}`, start: 'IDLE', finals: ['DONE'], delta };
    }

    function makeReceiver(n, buggy, dropDuplicateAuth = false) {
      const delta = { R_IDLE: {}, R_ERROR: {} };
      for (let i = 1; i <= n; i += 1) {
        delta.R_IDLE[`s${i}_auth_req`] = `GOT_AUTH${i}`;
        delta[`GOT_AUTH${i}`] = { [`s${i}_auth_ok`]: `AUTHED${i}` };
        delta[`AUTHED${i}`] = { [`s${i}_data`]: `GOT_DATA${i}` };
        delta[`GOT_DATA${i}`] = { [`s${i}_ack`]: 'R_IDLE' };
        if (!buggy) {
          if (!dropDuplicateAuth) delta[`GOT_AUTH${i}`][`s${i}_auth_req`] = `GOT_AUTH${i}`;
          delta[`GOT_DATA${i}`][`s${i}_data`] = `GOT_DATA${i}`;
        }
      }
      return { name: 'R', start: 'R_IDLE', finals: ['R_IDLE'], delta };
    }

    const alphabetOf = component => new Set(Object.values(component.delta).flatMap(transitions => Object.keys(transitions)));
    const stateKey = state => state.join('|');

    function stepGlobal(components, alphabets, state, event) {
      const next = [...state];
      for (let i = 0; i < components.length; i += 1) {
        if (!alphabets[i].has(event)) continue;
        const destination = components[i].delta[state[i]][event];
        if (destination === undefined) return null;
        next[i] = destination;
      }
      return next;
    }

    function explore(components) {
      const alphabets = components.map(alphabetOf);
      const events = [...new Set(alphabets.flatMap(alphabet => [...alphabet]))].sort();
      const start = components.map(component => component.start);
      const initialKey = stateKey(start);
      const seen = new Map([[initialKey, { state: start, parent: null, event: null }]]);
      const edges = [];
      const deadlocks = [];
      const queue = [start];
      let head = 0;

      while (head < queue.length) {
        const state = queue[head++];
        const from = stateKey(state);
        let enabled = 0;
        for (const event of events) {
          const next = stepGlobal(components, alphabets, state, event);
          if (!next) continue;
          enabled += 1;
          const to = stateKey(next);
          edges.push({ from, event, to });
          if (!seen.has(to)) {
            seen.set(to, { state: next, parent: from, event });
            queue.push(next);
          }
        }
        const isFinal = state.every((value, index) => components[index].finals.includes(value));
        if (enabled === 0 && !isFinal) deadlocks.push(from);
      }
      return { seen, edges, deadlocks, events, startKey: initialKey };
    }

    function traceTo(seen, key) {
      const events = [];
      while (seen.get(key)?.parent !== null && seen.has(key)) {
        const item = seen.get(key);
        events.push(item.event);
        key = item.parent;
      }
      return events.reverse();
    }

    function unreachableStates(components, result) {
      return components.map((component, index) => {
        const reached = new Set([...result.seen.values()].map(item => item.state[index]));
        return { name: component.name, list: Object.keys(component.delta).filter(state => !reached.has(state)) };
      });
    }

    function checkSequence(components, sequence) {
      const alphabets = components.map(alphabetOf);
      let current = components.map(component => component.start);
      const steps = [{ event: '(start)', state: current, ok: true }];
      for (let index = 0; index < sequence.length; index += 1) {
        const event = sequence[index];
        if (!alphabets.some(alphabet => alphabet.has(event))) {
          steps.push({ event, state: current, ok: false, why: 'unknown event', step: index + 1 });
          return { valid: false, steps };
        }
        const next = stepGlobal(components, alphabets, current, event);
        if (!next) {
          steps.push({ event, state: current, ok: false, why: 'not allowed in this state', step: index + 1 });
          return { valid: false, steps };
        }
        current = next;
        steps.push({ event, state: current, ok: true, step: index + 1 });
      }
      return { valid: true, steps };
    }

    return { makeSender, makeReceiver, explore, traceTo, unreachableStates, checkSequence, stateKey };
  })();

  // The pure model is also exposed for lightweight local inspection without a browser.
  if (typeof globalThis !== 'undefined') globalThis.ProtocolVerifierCore = CORE;
  if (typeof document === 'undefined') return;

  const $ = id => document.getElementById(id);
  const escapeHTML = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  let components = [];
  let result = null;
  let dotSource = '';

  function buildSystem() {
    const buggy = $('version').value === 'buggy';
    const count = Number.parseInt($('senders').value, 10);
    const mutation = !buggy && $('mutation').checked;
    const list = [];
    for (let i = 1; i <= count; i += 1) list.push(CORE.makeSender(i, buggy));
    list.push(CORE.makeReceiver(count, buggy, mutation));
    return { components: list, buggy, mutation, count };
  }

  function tupleLabel(state, comps = components) {
    return state.map((value, index) => `${comps[index].name}:${value}`).join('  ');
  }

  function makeDot(comps, exploration) {
    const ids = new Map();
    let index = 0;
    for (const key of exploration.seen.keys()) ids.set(key, `q${index++}`);
    let dot = 'digraph Protocol {\n  graph [rankdir=LR, bgcolor="transparent", pad="0.22", nodesep="0.28", ranksep="0.60", splines=true, overlap=false];\n';
    dot += '  node [shape=box, style="rounded,filled", fontname="Arial", fontsize=10, margin="0.12,0.08", color="#d3dbcf", fillcolor="#f4f6ef", fontcolor="#25372b", penwidth=1.1];\n';
    dot += '  edge [fontname="Arial", fontsize=8, color="#849386", fontcolor="#526253", arrowsize=0.65];\n';
    for (const [key, item] of exploration.seen) {
      const state = item.state;
      const label = state.map((value, i) => `${comps[i].name}:${value}`).join('\\n');
      const final = state.every((value, i) => comps[i].finals.includes(value));
      let attrs = `label="${label}"`;
      if (exploration.deadlocks.includes(key)) attrs += ', fillcolor="#fde0d8", color="#d16650", penwidth=2.2';
      else if (key === exploration.startKey) attrs += ', fillcolor="#e1efd3", color="#72a151", penwidth=2.2';
      else if (final) attrs += ', peripheries=2, fillcolor="#e0eaf5", color="#7291b5"';
      dot += `  ${ids.get(key)} [${attrs}];\n`;
    }
    for (const edge of exploration.edges) dot += `  ${ids.get(edge.from)} -> ${ids.get(edge.to)} [label="${edge.event}"];\n`;
    return `${dot}}\n`;
  }

  function renderDiagram(dot, stateCount) {
    const box = $('diagram');
    box.replaceChildren();
    box.setAttribute('aria-busy', 'true');
    if (stateCount > 60) {
      box.removeAttribute('aria-busy');
      box.innerHTML = `<div class="graph-fallback"><b>Diagram hidden at ${stateCount} states.</b>For a readable map, select one or two senders. The complete graph is still available in the DOT source below.</div>`;
      return;
    }
    if (typeof globalThis.Viz === 'undefined' || typeof globalThis.Viz.instance !== 'function') {
      box.removeAttribute('aria-busy');
      box.innerHTML = '<div class="graph-fallback"><b>Graphviz could not load.</b>The verifier still works offline. Open “DOT source &amp; offline fallback” below to copy the exact graph source.<code>DOT → external Graphviz viewer</code></div>';
      return;
    }
    globalThis.Viz.instance().then(viz => {
      if (!box.isConnected) return;
      const svg = viz.renderSVGElement(dot);
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', 'Graphviz diagram of reachable product states; green is start, blue double-ring is final, red is deadlock.');
      box.replaceChildren(svg);
      box.removeAttribute('aria-busy');
    }).catch(() => {
      box.removeAttribute('aria-busy');
      box.innerHTML = '<div class="graph-fallback"><b>Could not render the diagram.</b>All analysis is complete; use the generated DOT source below in a Graphviz viewer.</div>';
    });
  }

  function renderStats(exploration, unreachable, deadlocks) {
    const totalUnreachable = unreachable.reduce((sum, item) => sum + item.list.length, 0);
    const values = [
      ['Reachable global states', exploration.seen.size, '01'],
      ['Enabled transitions', exploration.edges.length, '02'],
      ['Deadlock states', deadlocks.length, '03'],
      ['Unreachable component states', totalUnreachable, '04']
    ];
    $('stats').innerHTML = values.map(([label, number, index]) => `<article class="stat-card${index === '03' && deadlocks.length ? ' alert' : ''}"><span class="stat-number">${number}</span><span class="stat-label">${label}</span><span class="stat-index">${index}</span></article>`).join('');
  }

  function renderVerdict(deadlocks, count, buggy, mutation) {
    const hasDeadlock = deadlocks.length > 0;
    const box = $('verdict');
    box.className = `verdict ${hasDeadlock ? 'bad' : 'ok'}`;
    box.innerHTML = `<span class="verdict-symbol" aria-hidden="true">${hasDeadlock ? '!' : '✓'}</span><div><div class="verdict-title">${hasDeadlock ? 'Deadlock detected' : 'No deadlock found'}</div><div class="verdict-sub">${hasDeadlock ? `${deadlocks.length} reachable non-final global state${deadlocks.length === 1 ? '' : 's'} have no enabled transition.` : 'Every reachable state can move on or is a valid final state.'}</div></div><div class="verdict-meta"><strong>${buggy ? 'BUGGY MODEL' : mutation ? 'FIXED · MUTATED' : 'FIXED MODEL'}</strong>${count} sender${count === 1 ? '' : 's'} + receiver</div>`;
    $('deadlockBadge').textContent = `${deadlocks.length} FOUND`;
    $('deadlockBadge').className = `count-badge${deadlocks.length ? '' : ' clear'}`;
  }

  function renderDeadlocks(exploration) {
    const target = $('deadlocks');
    if (!exploration.deadlocks.length) {
      target.innerHTML = '<div class="empty-state"><span class="empty-state-icon" aria-hidden="true">✓</span><span><strong>None found.</strong> No reachable non-final product state is stuck.</span></div>';
      return;
    }
    target.innerHTML = exploration.deadlocks.slice(0, 12).map((key, index) => {
      const trace = CORE.traceTo(exploration.seen, key);
      const traceHTML = trace.length ? trace.map((event, i) => `${i ? '<span class="trace-arrow" aria-hidden="true">→</span>' : ''}<span class="trace-event">${escapeHTML(event)}</span>`).join('') : '<span class="trace-event">(start state)</span>';
      return `<article class="deadlock-item"><div class="deadlock-head"><span class="deadlock-pill">deadlock ${index + 1}</span><span>${escapeHTML(tupleLabel(key.split('|')))}</span></div><div class="trace" aria-label="Shortest counterexample trace">${traceHTML}</div></article>`;
    }).join('') + (exploration.deadlocks.length > 12 ? `<p class="panel-intro">Showing 12 of ${exploration.deadlocks.length} deadlocked states.</p>` : '');
  }

  function renderUnreachable(items) {
    $('unreach').innerHTML = items.map(item => `<div class="unreachable-row"><span class="unreachable-name">${escapeHTML(item.name)}</span><span class="${item.list.length ? 'unreachable-states' : 'reachable-tag'}">${item.list.length ? item.list.map(escapeHTML).join(', ') : 'all declared states reached'}</span></div>`).join('');
  }

  function runSequence() {
    if (!components.length) return;
    const text = $('seq').value.trim();
    const output = $('seqOut');
    if (!text) { output.innerHTML = ''; return; }
    const sequence = text.split(/[\s,]+/).filter(Boolean);
    const replay = CORE.checkSequence(components, sequence);
    const last = replay.steps[replay.steps.length - 1];
    const finished = last.state.every((state, index) => components[index].finals.includes(state));
    const headline = replay.valid ? 'VALID sequence' : `INVALID at step ${last.step}`;
    const subline = replay.valid ? (finished ? 'Ends in a final state; protocol complete.' : 'Valid prefix, but ends non-final; protocol is not finished.') : `${last.why}: ${last.event}`;
    const rows = replay.steps.map((step, index) => {
      const resultText = step.ok ? (index === 0 ? 'START' : 'OK') : `REJECTED · ${escapeHTML(step.why)}`;
      return `<tr><td>${index === 0 ? '—' : index}</td><td>${escapeHTML(step.event)}</td><td class="step-state">${escapeHTML(tupleLabel(step.state))}</td><td class="${step.ok ? 'step-ok' : 'step-bad'}">${resultText}</td></tr>`;
    }).join('');
    output.innerHTML = `<div class="sequence-result-banner ${replay.valid ? 'valid' : 'invalid'}"><b>${escapeHTML(headline)}.</b><span>${escapeHTML(subline)}</span></div><div class="sequence-table-wrap"><table class="sequence-table"><thead><tr><th>#</th><th>Event</th><th>Global state after step</th><th>Result</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function renderTables(comps) {
    $('tables').innerHTML = comps.map(component => {
      const states = Object.keys(component.delta);
      const rows = states.map(state => {
        const transitions = Object.entries(component.delta[state]);
        if (!transitions.length) {
          const stateClass = state === component.start ? 'state-start' : component.finals.includes(state) ? 'state-final' : state === 'FAIL' || state === 'R_ERROR' ? 'state-unreachable' : '';
          return `<tr><td class="${stateClass}"><span class="state-chip">${escapeHTML(state)}</span></td><td colspan="2" class="no-transition">no transitions</td></tr>`;
        }
        return transitions.map(([event, next], rowIndex) => {
          const stateClass = state === component.start ? 'state-start' : component.finals.includes(state) ? 'state-final' : '';
          return `<tr><td class="${stateClass}">${rowIndex === 0 ? `<span class="state-chip">${escapeHTML(state)}</span>` : '<span class="state-chip">↳</span>'}</td><td>${escapeHTML(event)}</td><td>${escapeHTML(next)}</td></tr>`;
        }).join('');
      }).join('');
      const role = component.name === 'R' ? 'RECEIVER' : 'SENDER';
      return `<article class="dfa-card"><div class="dfa-card-head"><h3>${escapeHTML(component.name)}</h3><span class="dfa-role">${role}</span></div><div class="dfa-state-note">START <b>${escapeHTML(component.start)}</b> &nbsp;·&nbsp; FINAL <b>${escapeHTML(component.finals.join(', ') || '—')}</b></div><div class="transition-wrap"><table class="transition-table"><thead><tr><th>Current</th><th>Event</th><th>Next</th></tr></thead><tbody>${rows}</tbody></table></div></article>`;
    }).join('');
  }

  function verify() {
    const system = buildSystem();
    components = system.components;
    result = CORE.explore(components);
    const unreachable = CORE.unreachableStates(components, result);
    dotSource = makeDot(components, result);
    renderVerdict(result.deadlocks, system.count, system.buggy, system.mutation);
    renderStats(result, unreachable, result.deadlocks);
    renderDeadlocks(result);
    renderUnreachable(unreachable);
    $('dot').value = dotSource;
    renderDiagram(dotSource, result.seen.size);
    renderTables(components);
    const receiverBusy = document.querySelector('[data-seq*="s2_auth_req"]');
    if (receiverBusy) {
      receiverBusy.disabled = system.count < 2;
      receiverBusy.setAttribute('aria-disabled', String(system.count < 2));
      receiverBusy.title = system.count < 2 ? 'Choose at least 2 senders to use this example.' : 'Load the receiver-busy example.';
    }
    runSequence();
  }

  function syncMutationState() {
    const enabled = $('version').value === 'fixed';
    $('mutation').disabled = !enabled;
    $('mutationWrap').classList.toggle('is-disabled', !enabled);
    if (!enabled) $('mutation').checked = false;
  }

  $('verifyBtn').addEventListener('click', verify);
  $('checkBtn').addEventListener('click', runSequence);
  $('seq').addEventListener('keydown', event => { if (event.key === 'Enter') runSequence(); });
  $('version').addEventListener('change', () => { syncMutationState(); verify(); });
  $('senders').addEventListener('change', verify);
  $('mutation').addEventListener('change', verify);
  document.querySelectorAll('[data-seq]').forEach(button => {
    button.addEventListener('click', () => { $('seq').value = button.dataset.seq; runSequence(); });
  });
  $('copyDot').addEventListener('click', async event => {
    const button = event.currentTarget;
    try {
      await navigator.clipboard.writeText(dotSource);
      button.textContent = 'Copied';
    } catch {
      $('dot').focus(); $('dot').select();
      button.textContent = 'Select & copy';
    }
    window.setTimeout(() => { button.textContent = 'Copy DOT'; }, 1800);
  });

  syncMutationState();
  verify();
})();
