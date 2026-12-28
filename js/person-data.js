// What a person's page shows, for the TV and the phone: who they are, their titles in the libraries
// with the character they play, and the rest of their career. The biography and the career come from
// Plex's online catalogue (plex.discover); without it the libraries' titles and characters remain.
'use strict';

(function () {
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  // "1990-04-15" -> [1990, 4, 15], else null
  function day(s) {
    var m = /^(\d{4})-(\d\d)-(\d\d)/.exec(s || '');
    return m && [Number(m[1]), Number(m[2]), Number(m[3])];
  }
  function dayText(d) { return d[2] + ' ' + MONTHS[d[1] - 1] + ' ' + d[0]; }
  function age(from, to) {
    return to[0] - from[0] - (to[1] < from[1] || (to[1] === from[1] && to[2] < from[2]) ? 1 : 0);
  }

  function newestFirst(a, b) {
    var x = a.originallyAvailableAt || '';
    var y = b.originallyAvailableAt || '';
    return x < y ? 1 : x > y ? -1 : 0;
  }

  // Plex hides titles from a Home's other profiles without saying so: only the owner's can be told
  // that a title isn't there (as plugins/whats-coming does).
  function seesAll() {
    var me = PL.storage.get('profile', null);
    return !me || me.admin === true;
  }

  // tag: {id, tagKey (their id in Plex's catalogue)}; filter: 'actor' | 'director' | 'writer'
  PL.person = function (tag, filter) {
    var credits = null; // guid -> {role, item}, kept once read

    function online(path) {
      return tag.tagKey ? PL.plex.discover('/library/people/' + tag.tagKey + path) : Promise.reject(new Error('no tagKey'));
    }

    function readCredits() {
      if (credits) return Promise.resolve(credits);
      return online('/credits').then(function (mc) {
        var out = {};
        (mc.CreditGroup || []).forEach(function (g) {
          if (g.type !== filter) return;
          (g.Credit || []).forEach(function (c) {
            var m = c.Metadata;
            if (m) out['plex://' + m.type + '/' + m.ratingKey] = { role: filter === 'actor' ? c.role : undefined, item: m };
          });
        });
        return (credits = out);
      });
    }

    function query(section, params) {
      params.type = section.type === 'show' ? 2 : 1;
      params.excludeFields = 'summary';
      return PL.plex.get('/library/sections/' + section.key + '/all', params).then(function (mc) { return mc.Metadata || []; });
    }

    // Credited titles the person filter missed (Plex tags a show with its regulars, not its guests).
    function addCredited(results, guids) {
      return Promise.all(results.map(function (r) {
        var kind = 'plex://' + r.section.type + '/';
        var ask = guids.filter(function (g) { return g.indexOf(kind) === 0; });
        var pages = [];
        for (var i = 0; i < ask.length; i += 80) pages.push(query(r.section, { guid: ask.slice(i, i + 80).join(',') }));
        return Promise.all(pages).then(function (found) {
          var items = Array.prototype.concat.apply(r.items, found);
          return { section: r.section, items: found.some(function (f) { return f.length; }) ? items.sort(newestFirst) : items };
        });
      }));
    }

    // Characters the credits don't have, from the titles themselves (lists carry only three roles).
    function addRoles(results) {
      var bare = {};
      results.forEach(function (r) { r.items.forEach(function (i) { if (!i.role) bare[i.ratingKey] = i; }); });
      var keys = Object.keys(bare).slice(0, 40);
      if (filter !== 'actor' || tag.id == null || !keys.length) return results;
      return PL.plex.get('/library/metadata/' + keys.join(','), { excludeElements: 'Media,Chapter,Marker,Extras,Image', excludeFields: 'summary' }).then(function (mc) {
        (mc.Metadata || []).forEach(function (m) {
          var mine = (m.Role || []).filter(function (r) { return r.id === tag.id && r.role; })[0];
          if (mine && bare[m.ratingKey]) bare[m.ratingKey].role = mine.role;
        });
        return results;
      }, function () { return results; });
    }

    return {
      // {facts, summary}, or null when Plex has nothing or can't be reached
      about: function () {
        return online('').then(function (mc) {
          var m = (mc.Metadata || [])[0];
          return m ? { facts: PL.person.facts(m), summary: m.summary || '' } : null;
        }).catch(function () { return null; });
      },

      // Their titles per video library, newest first: [{section, items, err?}]
      titles: function () {
        var sections = (PL.app.sections || []).filter(function (s) { return s.type === 'movie' || s.type === 'show'; });
        return Promise.all(sections.map(function (s) {
          // someone from the online catalogue has no library id: career() finds their titles
          if (tag.id == null) return { section: s, items: [] };
          var p = { sort: 'originallyAvailableAt:desc', 'X-Plex-Container-Size': 200 };
          p[filter] = tag.id;
          return query(s, p).then(function (items) { return { section: s, items: items }; },
            function (err) { return { section: s, items: [], err: err }; });
        }));
      },

      // titles() with each character (item.role) and the credited titles it missed, and `missing`:
      // the credits that are in none of the libraries. failed: a library lookup didn't answer, so rows
      // from an earlier read are better than these.
      career: function (results) {
        // copies: a card is redrawn when its item's character differs from the one it was drawn with
        results = results.map(function (r) {
          return { section: r.section, err: r.err, items: r.items.map(function (i) { return Object.assign({}, i); }) };
        });
        return readCredits().then(function (all) {
          if (results.some(function (r) { return r.err; })) throw new Error('a library didn\'t answer');
          var have = {};
          var note = function (r) { r.items.forEach(function (i) { have[i.guid] = i; }); };
          results.forEach(note);
          return addCredited(results, Object.keys(all).filter(function (g) { return !have[g]; })).then(function (full) {
            full.forEach(note);
            var missing = Object.keys(all).filter(function (g) { return !have[g] && !/archive footage/i.test(all[g].role || ''); });
            return { results: full, missing: seesAll() ? missing.map(function (g) {
              var m = all[g].item;
              return { online: true, guid: g, ratingKey: m.ratingKey, type: m.type, title: m.title, year: m.year, thumb: m.thumb, art: m.art,
                originallyAvailableAt: m.originallyAvailableAt, role: all[g].role };
            }).sort(newestFirst) : [] };
          });
        }).catch(function (err) {
          if (tag.id == null) results.forEach(function (r) { r.err = r.err || err; }); // nothing else to go by
          return { results: results, missing: [], failed: !!credits };
        }).then(function (work) {
          work.results.forEach(function (r) {
            r.items.forEach(function (i) { if (credits && credits[i.guid]) i.role = credits[i.guid].role; });
          });
          return Promise.resolve(addRoles(work.results)).then(function () { return work; });
        });
      },
    };
  };

  PL.person.newestFirst = newestFirst;

  // "Acting · Born 15 April 1990 (age 36) in Paris, France"
  PL.person.facts = function (m) {
    var born = day(m.bornAt);
    var died = day(m.diedAt);
    var now = new Date();
    var out = m.knownFor ? [m.knownFor] : [];
    if (born || m.birthPlace) {
      out.push('Born' + (born ? ' ' + dayText(born) : '') +
        (born && !m.diedAt ? ' (age ' + age(born, [now.getFullYear(), now.getMonth() + 1, now.getDate()]) + ')' : '') +
        (m.birthPlace ? ' in ' + m.birthPlace : ''));
    }
    if (died) out.push('Died ' + dayText(died) + (born ? ' (aged ' + age(born, died) + ')' : ''));
    return out.join(' · ');
  };
})();
