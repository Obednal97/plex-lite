// A person's page on a phone or tablet: their round photo and name over a soft glow of their work,
// who they are, then one poster grid per library (Movies, TV Shows...), newest first, with the character
// they play, then what isn't in the libraries. The data: js/person-data.js, as on the TV.
// person: a Plex tag {id, tag, tagKey, role, thumb, filter} (Role / Director / Writer, or a search result).
// Web build only; modern JS (the TV never loads web/touch/).
'use strict';

(() => {
  if (!window.PL || !PL.isWeb || !PL.touch || !PL.touch.ui || !PL.touchDetailsLogic) return;
  const T = PL.touch;
  const ui = T.ui;
  const h = ui.h;
  const P = PL.ui;
  const D = PL.touchDetailsLogic;

  T.screens.person = (person) => {
    const name = person.tag || person.name || person.title || '';
    const id = D.personId(person);
    const filter = D.personFilter(person);
    const page = T.page('t-person');
    let alive = true;
    let gen = 0;

    const bar = ui.backBar({ title: name });
    page.el.appendChild(bar);
    const head = h('header.t-person-head');
    const glow = h('div.t-person-glow');
    head.appendChild(glow);
    const photo = h('div.t-person-big');
    if (person.thumb) photo.appendChild(ui.img(ui.imageUrl(person.thumb, 160, 160), null, true));
    else photo.appendChild(h('span', { text: name.split(/\s+/).map((w) => w[0] || '').slice(0, 2).join('') || '?' }));
    head.appendChild(photo);
    const who = h('div.t-person-who');
    who.appendChild(h('h1.t-person-name', { text: name }));
    const summary = h('div.t-person-sum');
    who.appendChild(summary);
    head.appendChild(who);
    page.el.appendChild(head);
    const body = h('div.t-person-body', null, ui.spinner());
    page.el.appendChild(body);

    const data = PL.person({ id, tagKey: person.tagKey }, filter);
    let bio = null;
    data.about().then((a) => {
      if (!alive || !a) return;
      if (a.facts) who.appendChild(h('div.t-person-facts', { text: a.facts }));
      if (!a.summary) return;
      bio = ui.synopsis(a.summary);
      bio.classList.add('t-person-bio');
      page.el.insertBefore(bio, body);
      bio.measure();
    });

    // The titles first, then again with characters and the rest of the career. quiet: again in place
    // (a watched mark, back from a title or the player), no spinner, drawn once.
    function load(quiet) {
      const g = ++gen;
      if (!quiet) body.replaceChildren(ui.spinner());
      const sections = (PL.app.sections || []).filter((s) => s.type === 'movie' || s.type === 'show');
      if (id == null || !sections.length) {
        body.replaceChildren(ui.empty('Nothing with ' + (name || 'this person') + ' in your libraries'));
        return;
      }
      data.titles().then((results) => {
        // (a quiet reload that failed keeps what is on screen)
        if (!alive || g !== gen || (quiet && results.some((r) => r.err))) return null;
        if (!quiet && results.some((r) => r.items.length)) render(results, []);
        return data.career(results).then((work) => { if (alive && g === gen && !(quiet && work.failed)) render(work.results, work.missing); });
      });
    }

    function section(title, items, opts) {
      const sec = h('section.t-person-sec');
      const hd = h('div.t-shelf-head');
      hd.appendChild(h('h2.t-shelf-title', { text: title }));
      hd.appendChild(h('span.t-person-count', { text: String(items.length) }));
      sec.appendChild(hd);
      const grid = h('div.t-grid.t-person-grid');
      items.forEach((it) => grid.appendChild(ui.poster(it, Object.assign({ caption: true }, opts))));
      sec.appendChild(grid);
      return sec;
    }

    function render(results, missing) {
      const found = results.filter((r) => r.items.length);
      const what = D.personSummary(results) || (missing.length ? 'Nothing in your libraries' : '');
      const role = filter === 'director' ? 'Director' : filter === 'writer' ? 'Writer' : '';
      summary.textContent = [role, what].filter(Boolean).join(' · ');
      if (!found.length && !missing.length) {
        const err = results.every((r) => r.err) ? results[0].err : null;
        body.replaceChildren(ui.empty(err ? PL.errorMessage(err) : 'Nothing with ' + (name || 'this person') + ' in your libraries'));
        if (err) body.appendChild(ui.button({ label: 'Try again', action: () => load() }));
        return;
      }
      const first = (found[0] ? found[0].items : missing)[0];
      const art = P.artPath(first);
      if (art && !glow.firstChild) glow.replaceChildren(ui.img(P.ambient(art), null, true));
      const secs = found.map((r) => section(r.section.title, r.items, { onChange: () => load(true) }));
      if (missing.length) {
        const tell = (it) => T.toast(it.title + ' isn\'t in your library');
        secs.push(section('Not in your library', missing, { onSelect: tell, onHold: tell }));
      }
      body.replaceChildren(...secs);
    }

    const onScroll = () => {
      const solid = head.getBoundingClientRect().bottom < 140;
      if (solid !== bar.classList.contains('t-solid')) bar.classList.toggle('t-solid', solid);
    };
    page.onShow = (o) => {
      window.addEventListener('scroll', onScroll, { passive: true });
      requestAnimationFrame(onScroll);
      if (o && o.back) load(true);
    };
    page.onHide = () => window.removeEventListener('scroll', onScroll);
    page.destroy = () => { alive = false; };
    page.title = name;
    load();
    return page;
  };
})();
