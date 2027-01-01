(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const data = JSON.parse($('report').textContent);
  const date = stamp => new Date(stamp).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
  function make(tag, text, className) {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    if (className) el.className = className;
    return el;
  }

  // File reports use sibling run directories. Reject URLs, absolute paths,
  // traversal past that directory, encoded delimiters and unexpected extensions.
  function local(path, endings) {
    if (typeof path !== 'string' || !endings.test(path)) return;
    const parts = path.split('/');
    if (parts[0] === '..' || parts[0] === '.') parts.shift();
    if (parts.length && parts.every(s => /^[a-zA-Z0-9_-][a-zA-Z0-9_ .-]*$/.test(s))) return path;
  }
  const png = path => local(path, /\.png$/i);

  document.title = data.name + ' · Game Eye';
  document.querySelector('h1').textContent = data.name;
  $('run').textContent = date(data.created) + '  ·  ' + (data.baseline ? 'Compared with ' + date(data.baseline) : 'First capture');
  function button(label, action) {
    const el = make('button', label);
    el.setAttribute('aria-label', label);
    el.onclick = action;
    return el;
  }

  function assetLink(label, href) {
    const el = make('a', label);
    el.href = href;
    el.target = '_blank';
    el.rel = 'noopener noreferrer';
    return el;
  }

  function image(path, alt) {
    const el = make('img');
    el.alt = alt;
    el.src = path;
    return el;
  }

  function splitView(picture, frame) {
    const before = image(frame.before, 'Before · ' + frame.id);
    before.className = 'before';
    const divider = make('input');
    divider.type = 'range';
    divider.setAttribute('aria-label', 'Before image width');
    divider.oninput = () => {
      picture.style.setProperty('--split', divider.value + '%');
      divider.setAttribute('aria-valuetext', divider.value + '% before');
    };
    divider.oninput();
    picture.append(before, make('span', '', 'separator'), divider);
  }

  function measurements(target, metrics) {
    target.replaceChildren();
    for (const [label, value] of Object.entries(metrics || {})) {
      const pair = make('div');
      pair.append(make('dt', label.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ')),
        make('dd', value == null ? 'Unavailable' : typeof value === 'object' ? JSON.stringify(value) : value));
      target.append(pair);
    }
    target.hidden = !target.childElementCount;
  }

  function marker(picture, issue, width, height) {
    const [x, y, w, h] = issue.rect;
    const mark = make('span', null, 'marker');
    mark.setAttribute('role', 'img');
    mark.setAttribute('aria-label', issue.title);
    const pct = n => 100 * n + '%';
    Object.assign(mark.style, {
      left: pct(x / width), top: pct(y / height), width: pct(w / width), height: pct(h / height),
    });
    picture.append(mark);
    $('description').append('  ·  ', issue.title);
    picture.scrollIntoView({ block: 'nearest' });
  }

  function percent(value) {
    return (value > 0 && value < 0.01 ? '<0.01' : +value.toFixed(2)) + '%';
  }

  function showFrame(frame) {
    $('title').textContent = frame.id;
    $('size').textContent = frame.size.replace('x', ' × ');
    measurements($('metrics'), frame.metrics);
    const before = png(frame.before), after = png(frame.after);
    const media = { Split: before && after, Before: before, After: after, Difference: png(frame.diff),
      Recording: local(frame.recording, /\.(webm|mp4)$/i) };
    const modes = Object.keys(media).filter(name => media[name]);
    const buttons = modes.map(mode => button(mode, () => display(mode)));
    $('modes').replaceChildren(...buttons);
    $('change').textContent = Number.isFinite(frame.changed) ? percent(frame.changed) + ' of pixels changed' +
      (frame.changed && Number.isFinite(frame.maxDelta) ? ' · largest channel change ' + frame.maxDelta + '/255' : '') : '';
    function display(mode, issue) {
      buttons.forEach(b => b.setAttribute('aria-pressed', b.textContent === mode));
      const path = mode === 'Evidence' ? png(issue?.evidence) : media[mode];
      const stage = $('stage');
      stage.replaceChildren();
      $('description').replaceChildren();
      if (!path) {
        stage.append(make('p', 'No capture available for this checkpoint.', 'empty quiet'));
        return;
      }
      if (mode === 'Split') {
        $('description').append(assetLink('Before', before), '  ← Drag to compare →  ', assetLink('After', after));
      } else {
        $('description').append(assetLink('Open ' + mode.toLowerCase(), path));
      }
      const unavailable = () => stage.replaceChildren(make('p', 'Could not load this file. Keep the report with its captures.', 'empty quiet'));
      if (mode === 'Recording') {
        const video = make('video');
        video.controls = true;
        video.preload = 'none';
        video.src = path;
        video.onerror = () => { if (video.isConnected) unavailable(); };
        stage.append(video);
        return;
      }
      const picture = make('div', null, 'picture');
      const [w, h] = frame.size.split('x').map(Number);
      picture.style.setProperty('--ratio', w / h);
      picture.append(image(path, (mode === 'Split' ? 'After' : mode) + ' · ' + frame.id));
      if (mode === 'Split') splitView(picture, frame);
      picture.querySelectorAll('img').forEach(el => {
        el.onerror = () => { if (el.isConnected) unavailable(); };
      });
      stage.append(picture);
      if (issue) marker(picture, issue, w, h);
    }
    display(modes[0]);
    return display;
  }

  const labels = {
    all: 'All', new: 'New', open: 'Open', resolved: 'Resolved', unverified: 'Unverified', observed: 'Observed',
  };
  const matches = issue => filter === 'all' || issue.status === filter;
  function showFindings(frame, display) {
    const issues = frame.issues.filter(matches);
    $('count').textContent = issues.length;
    const panel = $('findings');
    panel.replaceChildren();
    panel.scrollTop = 0;
    if (!issues.length) panel.append(make('p', 'No findings recorded for this checkpoint.', 'empty quiet'));
    for (const issue of issues) {
      const item = make('article');
      const meta = make('p', null, 'bar label');
      meta.append(make('span', labels[issue.status], issue.status), make('span', issue.severity, issue.severity));
      item.append(meta, make('h3', issue.title), make('p', issue.detail, 'quiet'));
      const before = issue.status === 'resolved' || issue.status === 'unverified';
      const evidence = before && png(issue.evidence);
      if (Array.isArray(issue.rect) && issue.rect.length === 4 && issue.rect.every(Number.isFinite) &&
          (evidence || png(before ? frame.before : frame.after))) {
        const mode = evidence ? 'Evidence' : before ? 'Before' : 'After';
        const locate = button('Locate ' + issue.title, () => display(mode, issue));
        locate.textContent = evidence ? 'Locate in original finding' : before ? 'Locate in before' : 'Locate in after';
        item.append(locate);
      }
      panel.append(item);
    }
  }

  const editor = data.editor;
  const frames = [...data.frames];
  let unity;
  if (editor) {
    unity = { id: 'Unity Editor', size: 'Scene inspection', issues: editor.findings };
    frames.push(unity);
    measurements($('summary'), editor.summary);
    if (local(editor.href, /\.json$/i)) $('editor-link').append(assetLink('Open inspection data', editor.href));
  }
  const issues = frames.flatMap(frame => frame.issues);
  const filters = new Map();
  let active, filter;
  function filterFrames(status) {
    filter = status;
    filters.forEach((el, key) => el.setAttribute('aria-pressed', key === filter));
    const rows = frames.filter(item => filter === 'all' || item.issues.some(matches));
    $('total').textContent = rows.length;
    const buttons = [];
    function select(frame) {
      active = frame;
      const index = rows.indexOf(frame);
      $('pick').selectedIndex = index;
      buttons.forEach((b, i) => b.setAttribute('aria-pressed', i === index));
      $('editor').hidden = frame !== unity;
      $('capture').hidden = frame === unity;
      document.querySelector('video')?.pause();
      showFindings(frame, frame === unity ? null : showFrame(frame));
    }
    $('pick').replaceChildren();
    for (const frame of rows) {
      const change = frame.changed > 0 ? percent(frame.changed) + ' changed' : '';
      const label = frame.id + ' · ' + frame.size.replace('x', ' × ') + (change ? ' · ' + change : '');
      const choice = button(label, () => select(frame));
      const desc = make('span', frame.id);
      desc.append(make('small', frame.size.replace('x', ' × ')));
      if (change) desc.append(make('small',change,'pixel-change'));
      choice.replaceChildren(desc);
      const thumb = png(frame.after) || png(frame.before);
      if (thumb) {
        const thumbnail = image(thumb, '');
        thumbnail.onerror = () => thumbnail.remove();
        choice.prepend(thumbnail);
      }
      const n = frame.issues.filter(matches).length;
      if (n) choice.append(make('b', n));
      buttons.push(choice);
      $('pick').append(make('option', label + (n ? ' (' + n + ')' : '')));
    }
    $('list').replaceChildren(...buttons);
    $('pick').onchange = () => select(rows[$('pick').selectedIndex]);
    if (rows.length) select(rows.includes(active) ? active : rows[0]);
    else {
      for (const id of ['checkpoints', 'capture', 'inspector']) $(id).hidden = true;
      $('empty').hidden = false;
    }
  }

  for (const [key, label] of Object.entries(labels)) {
    const n = key === 'all' ? issues.length : issues.filter(issue => issue.status === key).length;
    if (key !== 'all' && !n && (key === 'observed' ? data.baseline : !data.baseline)) continue;
    const control = button(label, () => filterFrames(key));
    control.prepend(make('strong', n, key));
    control.disabled = key !== 'all' && !n;
    filters.set(key, control);
    $('filters').append(control);
  }
  for (const note of data.notes || []) $('notes').append(make('p', note));
  $('notes').hidden = !$('notes').childElementCount;
  filterFrames('all');

  const history = [...(data.history || [])].sort((a, b) => Date.parse(b.created) - Date.parse(a.created));
  if (!history.length) $('runs').append(make('p', 'No earlier reports recorded.', 'empty quiet'));
  const max = history.reduce((maximum, row) => Math.max(maximum, row.issues), 1);
  for (const row of history) {
    const current = row.created === data.created;
    const item = make('div', null, 'history-row' + (current ? ' current' : ''));
    const label = date(row.created) + (current ? ' · This run' : '');
    item.append(local(row.href, /\.html$/i) && !current ? assetLink(label, row.href) : make('strong', label));
    const track = make('div', null, 'track');
    const background = make('div');
    const bar = make('b');
    bar.style.width = 100 * row.issues / max + '%';
    background.append(bar);
    track.append(make('span', row.issues), background);
    item.append(track);
    for (const key of ['new', 'resolved', 'frames']) {
      const cell = make('span', row[key] ?? '–', key);
      cell.append(make('span', key, 'quiet'));
      item.append(cell);
    }
    $('runs').append(item);
  }
  function historyView(enabled) {
    $('review').hidden = $('filters').hidden = enabled;
    $('notes').hidden = enabled || !$('notes').childElementCount;
    $('history').hidden = !enabled;
    $('showReview').setAttribute('aria-pressed', !enabled);
    $('showHistory').setAttribute('aria-pressed', enabled);
    document.querySelector('video')?.pause();
  }
  $('showReview').onclick = () => historyView(false);
  $('showHistory').onclick = () => historyView(true);
})();
