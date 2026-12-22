/* demo.js — One error followed through the layers of an app (4-act loop) for the faultline homepage.
   All content is built from hardcoded helper functions wrapping static string
   literals. No user input is involved. */

(function () {
  'use strict';

  // Syntax helpers — wrap text in .token-* spans
  function kw(t)   { return '<span class="token-keyword">' + t + '</span>'; }
  function fn(t)   { return '<span class="token-function">' + t + '</span>'; }
  function tp(t)   { return '<span class="token-type">' + t + '</span>'; }
  function str(t)  { return '<span class="token-string">' + t + '</span>'; }
  function num(t)  { return '<span class="token-number">' + t + '</span>'; }
  function fl(t)   { return '<span class="token-faultline">' + t + '</span>'; }
  function prop(t) { return '<span class="token-property">' + t + '</span>'; }

  function line(n, content) {
    return '<div class="demo-line"><span class="demo-gutter">' + n + '</span><span class="demo-line-code">' + content + '</span></div>';
  }

  // ── File name and caption for each act ─────────────────────────────────────
  var files = ['errors.ts', 'service.ts', 'import-users.ts', 'signup-form.ts'];
  var captions = [
    'Define the error once: its status, its data, and what a client may see.',
    'Throw it. <code>throws</code> puts it in the function’s type.',
    'A caller drops it. The linter knows what <code>signUp</code> throws.',
    'In the browser it is still typed. What the server kept back does not compile.'
  ];

  // ── Act 1: Define ──────────────────────────────────────────────────────────
  function buildAct1() {
    return (
      line(1, kw('const') + ' SignupErrors = ' + fl('defineErrors') + '(' + str("'Signup'") + ', {') +
      line(2, '  ' + prop('EmailTaken') + ': {') +
      line(3, '    ' + prop('status') + ': ' + num('409') + ',') +
      line(4, '    ' + prop('message') + ': (d: { email: ' + tp('string') + '; userId: ' + tp('string') + ' }) =&gt;') +
      line(5, '      ' + str('`${d.email} is already registered`') + ',') +
      line(6, '    ' + prop('expose') + ': { ' + prop('email') + ': ' + str("'string'") + ' },') +
      line(7, '  },') +
      line(8, '});') +
      '<div class="demo-gutter-pulse" id="pulse-1"></div>'
    );
  }

  // ── Act 2: Throw ───────────────────────────────────────────────────────────
  function buildAct2() {
    return (
      line(1, kw('const') + ' signUp = ' + fl('throws') + '(') +
      line(2, '  [' + fl('SignupErrors') + '.' + fl('EmailTaken') + '],') +
      line(3, '  ' + kw('async') + ' (email: ' + tp('string') + ') =&gt; {') +
      line(4, '    ' + kw('const') + ' user = ' + kw('await') + ' db.' + fn('findByEmail') + '(email);') +
      line(5, '    ' + kw('if') + ' (user) ' + kw('throw') + ' ' + fl('SignupErrors') + '.' + fl('EmailTaken') + '(') +
      line(6, '      { email, ' + prop('userId') + ': user.id });') +
      line(7, '    ' + kw('return') + ' db.' + fn('create') + '({ email });') +
      line(8, '  });') +
      '<div class="demo-gutter-pulse" id="pulse-2"></div>'
    );
  }

  // ── Act 3: Uncovered catch ─────────────────────────────────────────────────
  function buildAct3() {
    return (
      line(1, kw('try') + ' {') +
      line(2, '  ' + kw('await') + ' ' + fn('signUp') + '(email);') +
      line(3, '<span class="demo-squiggly" id="squig-3">} ' + kw('catch') + ' (e) {</span>') +
      line(4, '<span class="demo-squiggly" id="squig-3b">  failed.' + fn('push') + '(email);</span>') +
      line(5, '}') +
      '<div class="demo-tooltip" id="tip-3"><span class="tooltip-icon">⚠</span> <span class="tooltip-rule">faultline/uncovered-catch</span> signUp can throw Signup.EmailTaken</div>'
    );
  }

  // ── Act 4: Typed in the client ─────────────────────────────────────────────
  function buildAct4() {
    return (
      line(1, kw('const') + ' error = ' + fl('fromProblemDetails') + '(') +
      line(2, '  body, SignupErrors);') +
      line(3, '') +
      line(4, kw('if') + ' (error._tag === ' + str("'Signup.EmailTaken'") + ') {') +
      line(5, '  ' + fn('show') + '(error.data.email); <span class="demo-type-hint" id="hint-4">// ' + tp('string') + '</span>') +
      line(6, '  ' + fn('show') + '(error.data.<span class="demo-squiggly" id="squig-4">userId</span>);') +
      line(7, '}') +
      '<div class="demo-tooltip" id="tip-4"><span class="tooltip-icon">⚠</span> <span class="tooltip-rule">ts(2339)</span> Property \'userId\' does not exist</div>'
    );
  }

  // ── Build the editor ───────────────────────────────────────────────────────
  function buildEditor() {
    var el = document.getElementById('demo-editor');
    if (!el) return null;

    el.innerHTML =
      '<div class="demo-tab-bar">' +
        '<span class="demo-tab-icon">TS</span>' +
        '<span class="demo-tab-label" id="demo-tab-label">errors.ts</span>' +
      '</div>' +
      '<div class="demo-code-area">' +
        '<div class="demo-act" id="act-1">' + buildAct1() + '</div>' +
        '<div class="demo-act" id="act-2">' + buildAct2() + '</div>' +
        '<div class="demo-act" id="act-3">' + buildAct3() + '</div>' +
        '<div class="demo-act" id="act-4">' + buildAct4() + '</div>' +
      '</div>' +
      '<div class="demo-caption" id="demo-caption"></div>' +
      '<div class="demo-steps">' +
        files.map(function (file, i) {
          return '<button type="button" class="demo-step" aria-label="Step ' + (i + 1) + ': ' + file + '"></button>';
        }).join('') +
      '</div>';

    // Bind step dot clicks
    var dots = el.querySelectorAll('.demo-step');
    for (var i = 0; i < dots.length; i++) {
      dots[i].addEventListener('click', (function (idx) {
        return function () { jumpTo(idx); };
      })(i));
    }

    return el;
  }

  // ── Animation ──────────────────────────────────────────────────────────────
  var timers = [];

  function schedule(callback, ms) {
    timers.push(setTimeout(callback, ms));
  }

  function clearAllTimers() {
    for (var i = 0; i < timers.length; i++) clearTimeout(timers[i]);
    timers = [];
  }

  function setCaption(index) {
    var el = document.getElementById('demo-caption');
    if (el) el.innerHTML = captions[index];

    var label = document.getElementById('demo-tab-label');
    if (label) label.textContent = files[index];

    // Update step dots
    var dots = document.querySelectorAll('.demo-step');
    for (var i = 0; i < dots.length; i++) {
      dots[i].classList.toggle('is-active', i === index);
      dots[i].setAttribute('aria-pressed', String(i === index));
    }
  }

  function showAct(actId, captionIndex) {
    var acts = document.querySelectorAll('.demo-act');
    for (var i = 0; i < acts.length; i++) {
      acts[i].classList.remove('is-active');
      acts[i].setAttribute('aria-hidden', 'true');
    }

    var els = document.querySelectorAll('.demo-squiggly, .demo-tooltip, .demo-gutter-pulse, .demo-type-hint');
    for (var i = 0; i < els.length; i++) els[i].classList.remove('is-visible');

    var target = document.getElementById(actId);
    if (target) {
      target.classList.add('is-active');
      target.removeAttribute('aria-hidden');
    }

    setCaption(captionIndex);
  }

  function show(elemId) {
    var el = document.getElementById(elemId);
    if (el) el.classList.add('is-visible');
  }

  // What appears in each act once its code has been read
  var decorations = [
    ['pulse-1'],
    ['pulse-2'],
    ['squig-3', 'squig-3b', 'tip-3'],
    ['hint-4', 'squig-4', 'tip-4']
  ];
  var ACT_LENGTH = 4500;

  function playAct(index) {
    showAct('act-' + (index + 1), index);
    schedule(function () { decorations[index].forEach(show); }, 800);
  }

  function runDemoLoop(from) {
    clearAllTimers();
    playAct(from);
    schedule(function () { runDemoLoop((from + 1) % files.length); }, ACT_LENGTH);
  }

  // Choosing a step stops the loop: the reader is in control from then on
  function jumpTo(index) {
    clearAllTimers();
    playAct(index);
  }

  // Init
  var editor = buildEditor();
  if (editor) {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) playAct(0);
    else runDemoLoop(0);
  }
})();
