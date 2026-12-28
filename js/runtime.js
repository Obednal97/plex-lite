// Files whose length is far from the title's own runtime (a wrong, cut or double file). The expected
// runtime comes from Plex's online catalogue: the server only knows the file's.
'use strict';

(function () {
  var expected = {}; // guid -> ms (0: not known), kept for the session
  // The catalogue often has an episode's broadcast slot with its adverts (60 for 48 minutes), and
  // cuts and speeds differ, so only a clear miss counts.
  var OFF = 0.25;
  var OFF_MS = 5 * 60000;
  // one file for two episodes (S01E01-E02, S01E01E02, S01E01-02) is meant to be longer
  var DOUBLE = /s\d+e\d+(?:-?e\d|-\d{1,2}(?!\d))/i;

  function guidOf(item) {
    return (item.type === 'movie' || item.type === 'episode') && /^plex:\/\//.test(item.guid || '') ? item.guid : null;
  }

  // The length of the version furthest off, else 0.
  function offLength(item) {
    var want = expected[item.guid];
    var worst = 0;
    (item.Media || []).forEach(function (m) {
      var part = (m.Part || [])[0] || {};
      var by = Math.abs((m.duration || want) - want);
      if (want && by >= OFF_MS && by > want * OFF && by > Math.abs((worst || want) - want) && !DOUBLE.test(part.file || '')) worst = m.duration;
    });
    return worst;
  }

  // Sets item.offRuntime ("File 24m, expected 45m") on the movies and episodes that are off.
  // Resolves with the ones newly marked; none when the catalogue can't be reached.
  PL.markRuntimes = function (items) {
    var ask = items.map(guidOf).filter(function (g) { return g && expected[g] == null; });
    var pages = [];
    for (var i = 0; i < ask.length; i += 40) pages.push(ask.slice(i, i + 40));
    return Promise.all(pages.map(function (guids) {
      return PL.plex.discover('/library/metadata/' + guids.map(function (g) { return g.split('/').pop(); }).join(',')).then(function (mc) {
        guids.forEach(function (g) { expected[g] = 0; });
        (mc.Metadata || []).forEach(function (m) { expected[m.guid] = m.duration || 0; });
      }, function () {});
    })).then(function () {
      return items.filter(function (item) {
        var len = !item.offRuntime && guidOf(item) && offLength(item);
        if (len) item.offRuntime = 'File ' + PL.fmt.duration(len) + ', expected ' + PL.fmt.duration(expected[item.guid]);
        return !!len;
      });
    });
  };
})();
