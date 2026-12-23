(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const pad = (n) => String(n).padStart(2, '0');
  const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
  const SUBJECTS = (window.SUBJECTS || []).map((s) => ({
    ...s,
    questions: s.questions.map((q, i) => ({ id: i + 1, ...q })),
  }));

  /* ---------- Тіл (ҚАЗ / РУС) ---------- */
  const UI = window.UI_TEXT;
  let lang = 'kk';
  try { if (localStorage.getItem('quiz-lang') === 'ru') lang = 'ru'; } catch {}
  const T = (k, ...a) => { const v = UI[lang][k] ?? UI.kk[k]; return typeof v === 'function' ? v(...a) : v; };
  // Сұрақ/нұсқа мәтінін аудару: файлда қазақша, орысшасы js/i18n/ru.<пән>.js-те
  const tr = (subj, str) => (lang === 'ru' && window.I18N_RU?.[subj.id]?.[str]) || str;
  const sTitle = (s) => tr(s, s.title);
  const sShort = (s) => tr(s, s.short || s.title);
  const sDesc = (s) => tr(s, s.desc || '');
  function applyStatic() {
    document.documentElement.lang = lang === 'ru' ? 'ru' : 'kk';
    document.title = T('docTitle');
    $$('[data-i18n]').forEach((el) => { el.textContent = T(el.dataset.i18n); });
    $$('[data-i18n-html]').forEach((el) => { el.innerHTML = T(el.dataset.i18nHtml); });
    $$('[data-i18n-title]').forEach((el) => { el.title = T(el.dataset.i18nTitle); });
    $$('[data-i18n-aria]').forEach((el) => { el.setAttribute('aria-label', T(el.dataset.i18nAria)); });
    $$('#lang button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.l === lang)));
  }

  const stage = $('#stage');
  const screens = { intro: $('#intro'), pick: $('#pick'), quiz: $('#quiz'), result: $('#result') };

  /* ---------- Сахнаны масштабтау ---------- */
  // Альбомдық экранда 1280×720, телефонда (тік) 720×(1280+)
  function fit() {
    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
    const portrait = vh > vw * 1.1;
    const W = portrait ? 720 : 1280;
    const H = portrait ? Math.max(1280, Math.round(720 * vh / vw)) : 720;
    document.body.classList.toggle('portrait', portrait);
    stage.style.width = W + 'px';
    stage.style.height = H + 'px';
    const s = Math.min(vw / W, vh / H);
    stage.style.transform = `translate(-50%, -50%) scale(${s})`;
    stage.dataset.w = W;
    stage.style.setProperty('--py', `${(H - (portrait ? 1280 : 720)) / 2}px`);
  }
  window.addEventListener('resize', fit);
  fit();

  /* ---------- Мәтін + формула-суреттер ---------- */
  // «⟦img:math/q5.png⟧» белгісі сурет ретінде шығады
  const IMG_RE = /⟦img:([^⟧]+)⟧/g;
  function rich(el, str) {
    el.textContent = '';
    let last = 0;
    for (const m of str.matchAll(IMG_RE)) {
      if (m.index > last) el.append(str.slice(last, m.index));
      const img = document.createElement('img');
      img.className = 'fx';
      img.src = 'img/' + m[1];
      img.alt = T('formula');
      img.decoding = 'async';
      // суреттер 200 dpi-мен жасалған: экранда жартысындай өлшемде көрсетеміз
      const size = () => { img.style.height = `${Math.round(img.naturalHeight * 0.5)}px`; };
      if (img.complete && img.naturalHeight) size(); else img.addEventListener('load', size, { once: true });
      el.append(img);
      last = m.index + m[0].length;
    }
    if (last < str.length) el.append(str.slice(last));
  }
  const plainLen = (str) => str.replace(IMG_RE, '').length + (str.match(IMG_RE) || []).length * 30;

  /* ---------- Күй ---------- */
  const settings = { subject: 0, count: 0, order: 'seq', timer: true };
  let run = null;
  let current = 'intro';
  let busy = false;

  const store = {
    get(id) { try { return JSON.parse(localStorage.getItem('quiz-best-' + id)); } catch { return null; } },
    set(id, v) { try { localStorage.setItem('quiz-best-' + id, JSON.stringify(v)); } catch {} },
  };

  function shuffle(a) {
    a = a.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // Нұсқаларды араластырамыз: файлда дұрыс жауап әрқашан бірінші (o[0]).
  // «Барлық жауаптар дұрыс» сияқты нұсқалар соңында тұрады.
  function prepare(q, subj) {
    const opts = q.o.map((text, i) => ({ text, right: i === 0 }));
    const isMeta = (o) => /^(барлық|жоғарыдағы|барлығы|бәрі|дұрыс жауап жоқ)/i.test(o.text.trim());
    const meta = opts.filter(isMeta);
    const rest = shuffle(opts.filter((o) => !isMeta(o)));
    return { ...q, opts: rest.concat(meta), time: timeFor(q, subj) };
  }

  /* ---------- Күрделілікке қарай уақыт ---------- */
  function timeFor(q, subj) {
    if (q.t) return q.t;
    const chars = plainLen(q.q) + q.o.reduce((s, o) => s + plainLen(o), 0);
    let sec = 10 + chars / 13;
    if (/емес|жатпайды|қате|дұрыс емес/i.test(q.q)) sec += 5;
    if (q.o.some((o) => /^барлық|^жоғарыдағы/i.test(o))) sec += 5;
    sec += subj.extraTime || 0;
    sec = Math.ceil(sec / 5) * 5;
    return Math.max(15, Math.min(150, sec));
  }
  function levelOf(sec, subj) {
    const base = subj.extraTime || 0;
    const lvl = sec <= 25 + base ? 1 : sec <= 40 + base ? 2 : 3;
    return [lvl, T('levels')[lvl - 1]];
  }

  /* ---------- Экран ауыстыру: «перде» ---------- */
  const curtain = $('#curtain');
  const curtainLabel = $('#curtain-label');
  const curtainSh = $('.curtain-sh');
  const CLOSED = 'polygon(115% 0, 115% 0, 100% 100%, 100% 100%)';
  const COVER = 'polygon(0% 0, 115% 0, 100% 100%, -15% 100%)';
  const GONE = 'polygon(0% 0, 0% 0, -15% 100%, -15% 100%)';

  async function transition(label, swap, fast = false) {
    busy = true;
    curtain.classList.add('busy');
    curtainLabel.textContent = label || '';
    const tIn = fast ? 360 : 520, tOut = fast ? 400 : 560;
    curtainSh.animate(
      [{ transform: 'rotate(-90deg) scale(.6)', opacity: 0 }, { transform: 'rotate(0) scale(1)', opacity: 1 }],
      { duration: tIn + 120, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' }
    );
    await curtain.animate([{ clipPath: CLOSED }, { clipPath: COVER }],
      { duration: tIn, easing: 'cubic-bezier(.77,0,.18,1)', fill: 'forwards' }).finished;
    swap();
    await wait(fast ? 90 : 220);
    curtainSh.animate(
      [{ transform: 'rotate(0) scale(1)', opacity: 1 }, { transform: 'rotate(90deg) scale(1.3)', opacity: 0 }],
      { duration: tOut, easing: 'ease-in', fill: 'forwards' }
    );
    await curtain.animate([{ clipPath: COVER }, { clipPath: GONE }],
      { duration: tOut, easing: 'cubic-bezier(.77,0,.18,1)', fill: 'forwards' }).finished;
    curtain.classList.remove('busy');
    busy = false;
  }

  const langBox = $('#lang');
  function show(name) {
    Object.entries(screens).forEach(([k, el]) => el.classList.toggle('active', k === name));
    current = name;
    // тест кезінде ауыстырғыш жоғарғы панельде, басқа экрандарда — бұрышта
    if (name === 'quiz') $('.qbar .stats').prepend(langBox); else stage.prepend(langBox);
    langBox.classList.toggle('inbar', name === 'quiz');
  }

  /* ---------- Басты бет ---------- */
  const totalQ = SUBJECTS.reduce((s, x) => s + x.questions.length, 0);
  function renderIntro() {
    $('#intro-meta').textContent = T('subjects', SUBJECTS.length);
    $('#intro-total').textContent = T('total', totalQ);
    $$('.intro-art .tag').forEach((t, i) => {
      const s = SUBJECTS[i];
      if (s) t.textContent = sShort(s); else t.remove();
    });
  }
  applyStatic();
  renderIntro();
  $('#start').addEventListener('click', () => {
    if (busy) return;
    transition('', () => { renderPick(); show('pick'); });
  });

  /* ---------- Пән таңдау ---------- */
  const list = $('#subj-list');
  function bestLabel(s) {
    const b = store.get(s.id);
    return b ? `${b.pct}%` : '';
  }
  // Топтар: бірнеше пән бір батырманың ішінде (мысалы, «Пәнаралық»)
  const GROUPS = window.SUBJECT_GROUPS || [];
  const idxOf = (id) => SUBJECTS.findIndex((s) => s.id === id);
  let group = null;       // ашық тұрған топ (null — негізгі тізім)
  let groupFocus = null;  // негізгі тізімде пернетақтамен белгіленген топ
  const pickSection = $('#pick');

  // Қазір экрандағы жолдар: пән ({ i }) немесе топ ({ g })
  function pickItems() {
    if (group) return group.subjects.map((id) => ({ i: idxOf(id) }));
    const hidden = new Set(GROUPS.flatMap((g) => g.only));
    return SUBJECTS.map((s, i) => ({ i })).filter(({ i }) => !hidden.has(SUBJECTS[i].id)).concat(GROUPS.map((g) => ({ g })));
  }
  function renderPick() {
    list.innerHTML = '';
    const items = pickItems();
    const inView = items.some((it) => it.i === settings.subject);
    if (!inView && !groupFocus) settings.subject = items[0].i;
    $('#pick-title').textContent = group ? group.title[lang] : T('pickTitle');
    items.forEach(({ i, g }, k) => {
      const s = SUBJECTS[i];
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.className = 'subj' + (g ? ' group' : '');
      if (g) b.dataset.g = g.id; else b.dataset.i = i;
      b.style.setProperty('--d', `${0.2 + k * 0.07}s`);
      const sub = g ? T('groupCount', g.subjects.length) : T('qCount', s.questions.length);
      b.innerHTML = `<span class="s-n">${pad(k + 1)}</span><span class="s-t"><span class="s-name"></span><span class="s-c">${sub}</span></span><span class="s-best"></span>`;
      $('.s-name', b).textContent = g ? g.title[lang] : sTitle(s);
      if (g) $('.s-best', b).textContent = '→';
      else { $('.s-best', b).title = T('best'); $('.s-best', b).textContent = bestLabel(s); }
      b.addEventListener('click', () => (g ? openGroup(g) : selectSubject(i)));
      li.append(b);
      list.append(li);
    });
    if (groupFocus) focusGroup(groupFocus); else selectSubject(settings.subject, true);
  }
  function openGroup(g) {
    if (busy) return;
    transition(g.title[lang], () => { group = g; groupFocus = null; renderPick(); }, true);
  }
  // Топ белгіленгенде оң жақта баптаулардың орнына топ сипаттамасы тұрады
  function focusGroup(g) {
    groupFocus = g;
    pickSection.classList.add('on-group');
    $$('.subj', list).forEach((b) => b.classList.toggle('on', b.dataset.g === g.id));
    $('#pick-subj').textContent = g.title[lang];
    $('#pick-desc').textContent = g.desc[lang];
    $('#go-label').textContent = T('open');
  }
  function movePick(step) {
    const items = pickItems();
    const cur = items.findIndex((it) => (groupFocus ? it.g === groupFocus : it.i === settings.subject));
    const it = items[(cur + step + items.length) % items.length];
    if (it.g) focusGroup(it.g); else selectSubject(it.i);
    $('.subj.on', list)?.scrollIntoView({ block: 'nearest' });
  }
  function selectSubject(i, initial = false) {
    settings.subject = i;
    groupFocus = null;
    pickSection.classList.remove('on-group');
    $('#go-label').textContent = T('go');
    const s = SUBJECTS[i];
    $$('.subj', list).forEach((b) => b.classList.toggle('on', b.dataset.i === String(i)));
    const name = $('#pick-subj');
    name.textContent = sTitle(s);
    if (!initial) { name.classList.remove('swap'); void name.offsetWidth; name.classList.add('swap'); }
    $('#pick-desc').textContent = sDesc(s);
    // сұрақ саны
    const n = s.questions.length;
    const seg = $('#count-seg');
    seg.innerHTML = '';
    const opts = [10, 25, 50].filter((x) => x < n).map((x) => [x, String(x)]);
    opts.push([n, T('all', n)]);
    if (!opts.some(([v]) => v === settings.count)) settings.count = n;
    opts.forEach(([v, label]) => {
      const b = document.createElement('button');
      b.dataset.v = v; b.textContent = label; b.setAttribute('role', 'radio');
      if (v === settings.count) b.classList.add('on');
      seg.append(b);
    });
  }
  function bindSeg(seg, apply) {
    seg.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      $$('button', seg).forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); });
      apply(b.dataset.v);
    });
  }
  bindSeg($('#count-seg'), (v) => { settings.count = Number(v); });
  bindSeg($('#order-seg'), (v) => { settings.order = v; });
  bindSeg($('#timer-seg'), (v) => { settings.timer = v === 'on'; });
  $('#pick-back').addEventListener('click', () => {
    if (busy) return;
    if (group) transition('', () => { groupFocus = group; group = null; renderPick(); }, true);
    else transition('', () => show('intro'));
  });

  function startRun(questions, label) {
    const subj = SUBJECTS[settings.subject];
    const prepared = questions.map((q) => prepare(q, subj));
    run = { subj, list: prepared, idx: 0, score: 0, streak: 0, best: 0, answered: false, wrong: [], started: Date.now() };
    $('#brand-name').textContent = sTitle(subj);
    $('#timer').classList.toggle('off', !settings.timer);
    transition(label, () => {
      show('quiz');
      $('#score').textContent = '0';
      setStreak(0);
      renderQuestion();
    });
  }

  $('#go').addEventListener('click', () => {
    if (busy) return;
    if (groupFocus) { openGroup(groupFocus); return; }
    const subj = SUBJECTS[settings.subject];
    let qs = settings.order === 'rnd' ? shuffle(subj.questions) : subj.questions.slice();
    qs = qs.slice(0, settings.count);
    startRun(qs, T('started'));
  });

  /* ---------- Таймер ---------- */
  const timer = { raf: 0, t0: 0, total: 0, stopped: true };
  const tFg = $('#t-fg'), tNum = $('#t-num'), tBox = $('#timer');
  function startTimer(sec) {
    stopTimer();
    if (!settings.timer) return;
    timer.total = sec * 1000;
    timer.t0 = performance.now() + 450; // кіру анимациясы біткенше күтеміз
    timer.stopped = false;
    tBox.classList.remove('warn', 'danger', 'stopped');
    const step = (now) => {
      if (timer.stopped) return;
      const left = Math.max(0, timer.total - Math.max(0, now - timer.t0));
      const k = left / timer.total;
      tFg.style.strokeDasharray = `${k * 100} 100`;
      const s = Math.ceil(left / 1000);
      if (tNum.textContent !== String(s)) tNum.textContent = s;
      tBox.classList.toggle('warn', k <= 0.5 && s > 5);
      tBox.classList.toggle('danger', s <= 5);
      if (left <= 0) { timer.stopped = true; timeUp(); return; }
      timer.raf = requestAnimationFrame(step);
    };
    timer.raf = requestAnimationFrame(step);
  }
  function stopTimer() {
    timer.stopped = true;
    cancelAnimationFrame(timer.raf);
    tBox.classList.add('stopped');
    tBox.classList.remove('danger');
  }

  /* ---------- Сұрақ ---------- */
  const qbody = $('#qbody');
  const optsEl = $('#opts');
  const nextBtn = $('#next');
  const verdict = $('#verdict');
  const hintHTML = () => `<span class="v-hint">${T('hint')}</span>`;

  function renderQuestion() {
    const q = run.list[run.idx];
    const total = run.list.length;
    run.answered = false;

    const num = $('#qnum');
    num.textContent = pad(run.idx + 1);
    num.classList.toggle('long', run.idx + 1 >= 100);
    $('#qtotal').textContent = `/ ${pad(total)}`;
    $('#qsrc').textContent = T('src', q.n || q.id);
    $('#track-fill').style.width = `${(run.idx / total) * 100}%`;

    // күрделілік
    const [lvl, lname] = levelOf(q.time, run.subj);
    $('#t-level').innerHTML = settings.timer ? `${[1, 2, 3].map((k) => `<i class="${k <= lvl ? 'f' : ''}"></i>`).join('')} ${lname}` : '';
    tNum.textContent = q.time;
    tFg.style.strokeDasharray = '100 100';

    // Мәтін ұзындығына қарай өлшем
    const len = plainLen(q.q) + q.opts.reduce((s, o) => s + plainLen(o.text), 0);
    const longest = Math.max(...q.opts.map((o) => plainLen(o.text)));
    const size = len > 380 || longest > 110 ? 's' : len > 250 || longest > 70 ? 'm' : '';
    const qt = $('#qtext');
    const ql = plainLen(q.q);
    qt.className = 'qtext reveal-q ' + (ql > 150 ? 's' : ql > 90 ? 'm' : '');
    qt.style.setProperty('--d', '.05s');
    rich(qt, tr(run.subj, q.q));
    // формула-нұсқалар екі бағанда — биік матрицалар сыйып кетуі үшін
    const imgOpts = q.opts.some((o) => o.text.includes('⟦img:'));
    optsEl.className = 'opts ' + size + (imgOpts ? ' cols' : '');

    optsEl.innerHTML = '';
    q.opts.forEach((o, i) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.className = 'opt';
      b.style.setProperty('--d', `${0.18 + i * 0.07}s`);
      b.dataset.i = i;
      b.innerHTML = `<span class="letter">${LETTERS[i]}</span><span class="txt"></span>
        <svg class="mark" viewBox="0 0 28 28"><path d="${o.right ? 'M6 15 L12 21 L23 8' : 'M8 8 L20 20 M20 8 L8 20'}"/></svg>`;
      rich($('.txt', b), tr(run.subj, o.text));
      b.addEventListener('click', () => answer(i));
      li.appendChild(b);
      optsEl.appendChild(li);
    });

    run.v = null;
    verdict.innerHTML = hintHTML();
    nextBtn.classList.add('off');
    $('#next-label').textContent = run.idx === total - 1 ? T('result') : T('next');

    qbody.classList.remove('in', 'settled');
    void qbody.offsetWidth; // анимацияны қайта іске қосу
    qbody.classList.add('in');
    startTimer(q.time);
  }

  function setStreak(n) {
    $('#streak-n').textContent = n;
    $('#streak').classList.toggle('hot', n >= 3);
  }

  // i = таңдалған нұсқа; -1 = уақыт бітті
  function answer(i) {
    if (!run || run.answered || busy || current !== 'quiz') return;
    const q = run.list[run.idx];
    const btns = $$('.opt', optsEl);
    if (i >= btns.length) return;
    run.answered = true;
    stopTimer();
    optsEl.classList.add('locked');
    qbody.classList.add('settled'); // кіру анимациясын тоқтатамыз

    const rightIdx = q.opts.findIndex((o) => o.right);
    const ok = i === rightIdx;
    btns.forEach((b, k) => {
      if (k === rightIdx) b.classList.add('right');
      if (k === i) b.classList.add('chosen');
      if (k === i && !ok) b.classList.add('wrong');
      if (k !== i && k !== rightIdx) b.classList.add('dim');
    });

    if (ok) {
      run.score++;
      run.streak++;
      run.best = Math.max(run.best, run.streak);
      const sc = $('#score');
      sc.textContent = run.score;
      sc.classList.remove('bump'); void sc.offsetWidth; sc.classList.add('bump');
      burst(btns[i]);
      run.v = { ok: true, streak: run.streak, p: Math.floor(Math.random() * 5) };
    } else {
      run.streak = 0;
      run.wrong.push({ q, chosen: i, rightIdx });
      btns[rightIdx].classList.add('reveal-right');
      run.v = { ok: false, timeUp: i < 0, rightIdx };
    }
    showVerdict();
    setStreak(run.streak);
    $('#track-fill').style.width = `${((run.idx + 1) / run.list.length) * 100}%`;
    nextBtn.classList.remove('off');
    nextBtn.focus({ preventScroll: true });
  }
  function showVerdict() {
    const v = run && run.v;
    if (!v) { verdict.innerHTML = hintHTML(); return; }
    if (v.ok) {
      const praise = T('praise');
      const word = v.streak >= 3 ? T('inARow', v.streak) : praise[v.p % praise.length];
      verdict.innerHTML = `<span class="v ok"><span class="pill">+1</span> ${word}</span>`;
    } else {
      const why = v.timeUp ? T('timeUp') : T('wrong');
      verdict.innerHTML = `<span class="v bad"><span class="pill">0</span><span>${why} ${T('rightIs')} <em>${LETTERS[v.rightIdx]}</em></span></span>`;
    }
  }
  function timeUp() {
    if (!run || run.answered) return;
    answer(-1);
  }

  function next() {
    if (!run || busy || current !== 'quiz') return;
    if (!run.answered) {
      nextBtn.classList.remove('nope'); void nextBtn.offsetWidth; nextBtn.classList.add('nope');
      verdict.innerHTML = `<span class="v bad">${T('answerFirst')}</span>`;
      setTimeout(() => { if (run && !run.answered) verdict.innerHTML = hintHTML(); }, 1600);
      return;
    }
    if (run.idx >= run.list.length - 1) return finish();
    run.idx++;
    optsEl.classList.remove('locked');
    transition(`№ ${pad(run.idx + 1)}`, renderQuestion, true);
  }
  nextBtn.addEventListener('click', next);

  /* ---------- Бөлшектер ---------- */
  function burst(el) {
    const box = $('#burst');
    const sr = stage.getBoundingClientRect();
    const scale = sr.width / Number(stage.dataset.w);
    const r = el.getBoundingClientRect();
    const cx = (r.left - sr.left + 40 * scale) / scale;
    const cy = (r.top - sr.top + r.height / 2) / scale;
    const colors = ['#D4952A', '#3D7A4F', '#1F4A75', '#B83A2B', '#1F1A17'];
    for (let k = 0; k < 22; k++) {
      const p = document.createElement('i');
      const a = Math.random() * Math.PI * 2;
      const d = 60 + Math.random() * 110;
      p.style.left = cx + 'px';
      p.style.top = cy + 'px';
      p.style.background = colors[k % colors.length];
      p.style.setProperty('--x', `${Math.cos(a) * d}px`);
      p.style.setProperty('--y', `${Math.sin(a) * d - 30}px`);
      p.style.setProperty('--r', `${Math.random() * 540 - 270}deg`);
      if (k % 3 === 0) p.style.borderRadius = '50%';
      if (k % 4 === 1) { p.style.width = '4px'; p.style.height = '14px'; }
      box.appendChild(p);
      setTimeout(() => p.remove(), 1000);
    }
  }

  /* ---------- Нәтиже ---------- */
  function finish() {
    stopTimer();
    const total = run.list.length;
    const pct = Math.round((run.score / total) * 100);
    const secs = Math.round((Date.now() - run.started) / 1000);
    const prev = store.get(run.subj.id);
    if (!prev || pct > prev.pct) store.set(run.subj.id, { pct, n: total });
    run.pct = pct;
    transition(T('result'), () => {
      show('result');
      $('#r-frac').textContent = `${run.score} / ${total}`;
      $('#r-ok').textContent = run.score;
      $('#r-bad').textContent = total - run.score;
      $('#r-streak').textContent = run.best;
      $('#r-time').textContent = `${Math.floor(secs / 60)}:${pad(secs % 60)}`;
      const color = pct >= 70 ? 'var(--ok)' : pct >= 50 ? 'var(--gold)' : 'var(--bad)';
      resultTexts();

      const fg = $('#g-fg');
      fg.style.transition = 'none';
      fg.style.strokeDasharray = '0 100';
      fg.style.stroke = color;
      void fg.getBoundingClientRect();
      fg.style.transition = '';

      const hasWrong = run.wrong.length > 0;
      $('#retry-wrong').hidden = !hasWrong;
      $('#review-btn').hidden = !hasWrong;
      $('#review').classList.remove('open');
      buildReview();
    });
    setTimeout(() => {
      $('#g-fg').style.strokeDasharray = `${pct} 100`;
      countUp($('#r-pct'), pct, 1800);
    }, 900);
  }

  function resultTexts() {
    const pct = run.pct;
    const g = pct >= 90 ? 0 : pct >= 70 ? 1 : pct >= 50 ? 2 : 3;
    $('#r-kicker').textContent = T('finishedSubj', sTitle(run.subj));
    $('#r-title').textContent = T('grades')[g][0];
    $('#r-text').textContent = T('grades')[g][1];
  }

  function countUp(el, to, ms) {
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / ms);
      const e = k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      el.textContent = Math.round(to * e);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function buildReview() {
    const box = $('#review-list');
    box.innerHTML = '';
    if (!run.wrong.length) {
      box.innerHTML = `<div class="rv-empty">${T('noWrong')}</div>`;
      return;
    }
    run.wrong.forEach(({ q, chosen, rightIdx }) => {
      const d = document.createElement('div');
      d.className = 'rv';
      d.innerHTML = `<div class="rv-q"><span>№${q.id}</span><span class="rv-qt"></span></div>
        <div class="rv-a no"><b>${chosen < 0 ? '⏱' : LETTERS[chosen]}</b><span></span></div>
        <div class="rv-a yes"><b>${LETTERS[rightIdx]}</b><span></span></div>`;
      rich($('.rv-qt', d), tr(run.subj, q.q));
      if (chosen < 0) $('.no span', d).textContent = T('noAnswer');
      else rich($('.no span', d), tr(run.subj, q.opts[chosen].text));
      rich($('.yes span', d), tr(run.subj, q.opts[rightIdx].text));
      box.appendChild(d);
    });
  }

  $('#review-btn').addEventListener('click', () => $('#review').classList.add('open'));
  $('#review-close').addEventListener('click', () => $('#review').classList.remove('open'));
  $('#retry-wrong').addEventListener('click', () => {
    if (busy || !run.wrong.length) return;
    const ids = new Set(run.wrong.map((w) => w.q.id));
    startRun(run.subj.questions.filter((q) => ids.has(q.id)), T('wrongRun'));
  });
  $('#restart').addEventListener('click', () => {
    if (busy) return;
    transition('', () => { run = null; renderPick(); show('pick'); });
  });

  /* ---------- Тілді ауыстыру ---------- */
  // Экранды қайта құрмаймыз: тек мәтіндерді аударамыз, тест күйі (жауаптар, таймер) сақталады
  function refreshQuestion() {
    const q = run.list[run.idx];
    $('#brand-name').textContent = sTitle(run.subj);
    $('#qsrc').textContent = T('src', q.n || q.id);
    if (settings.timer) {
      const [lvl, lname] = levelOf(q.time, run.subj);
      $('#t-level').innerHTML = `${[1, 2, 3].map((k) => `<i class="${k <= lvl ? 'f' : ''}"></i>`).join('')} ${lname}`;
    }
    rich($('#qtext'), tr(run.subj, q.q));
    $$('.opt', optsEl).forEach((b, i) => rich($('.txt', b), tr(run.subj, q.opts[i].text)));
    $('#next-label').textContent = run.idx === run.list.length - 1 ? T('result') : T('next');
    showVerdict();
  }
  function setLang(l) {
    if (l === lang) return;
    lang = l;
    try { localStorage.setItem('quiz-lang', l); } catch {}
    applyStatic();
    renderIntro();
    if (current === 'pick') renderPick();
    if (current === 'quiz' && run) refreshQuestion();
    if (current === 'result' && run) { resultTexts(); buildReview(); }
  }
  $$('#lang button').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); setLang(b.dataset.l); b.blur(); }));

  /* ---------- Пернетақта ---------- */
  const KEYMAP = { 1: 0, 2: 1, 3: 2, 4: 3, 5: 4, a: 0, b: 1, c: 2, d: 3, e: 4, ф: 0, и: 1, с: 2, в: 3, у: 4 };
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (current === 'intro' && e.key === 'Enter') { e.preventDefault(); $('#start').click(); return; }
    if (current === 'pick') {
      if (e.key === 'Enter') { e.preventDefault(); $('#go').click(); }
      if (e.key === 'ArrowDown') { e.preventDefault(); movePick(1); }
      if (e.key === 'ArrowUp') { e.preventDefault(); movePick(-1); }
      if (e.key === 'Escape') { e.preventDefault(); $('#pick-back').click(); }
      return;
    }
    if (current === 'quiz') {
      if (k in KEYMAP && !run.answered) { answer(KEYMAP[k]); return; }
      if (e.key === 'Enter' || e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); next(); }
    }
    if (current === 'result' && e.key === 'Escape') $('#review').classList.remove('open');
  });
})();
