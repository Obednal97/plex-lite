// A film or show that isn't in the libraries (item.online: js/person-data.js), for the TV's and the
// phone's title page: its details from Plex's online catalogue, and what its Request button does.
'use strict';

(function () {
  // The title as the library would describe it. The catalogue's person ids are its own (a library
  // tag's tagKey), so its people have no id.
  PL.onlineTitle = function (item) {
    var tags = function (list) {
      return (list || []).map(function (p) { return { tag: p.tag, tagKey: p.id, role: p.role, thumb: p.thumb }; });
    };
    return PL.plex.discover('/library/metadata/' + item.ratingKey).then(function (mc) {
      var m = (mc.Metadata || [])[0];
      if (!m) throw new Error('Plex has no details for this title');
      return Object.assign({}, m, { online: true, Role: tags(m.Role), Director: tags(m.Director), Writer: tags(m.Writer) });
    });
  };

  // The button: {label, done, run()}. A plugin's when one takes requests (Overseerr, once this
  // profile is signed in to it), else the account's Plex watchlist. changed(): ask again.
  PL.requestButton = function (full, changed) {
    return PL.plugins.request(full, changed).then(function (b) { return b || watchlist(full, changed); });
  };

  function watchlist(full, changed) {
    var known = full.watchlisted != null ? Promise.resolve(full.watchlisted)
      : PL.plex.discover('/library/metadata/' + full.ratingKey + '/userState').then(function (mc) {
        return !!((mc.UserState || [])[0] || {}).watchlistedAt;
      }, function () { return false; });
    return known.then(function (on) {
      return {
        label: on ? 'On your watchlist' : 'Request',
        done: on,
        run: function () {
          PL.plex.discover('/actions/' + (on ? 'removeFromWatchlist' : 'addToWatchlist') + '?ratingKey=' + full.ratingKey, 'PUT').then(function () {
            full.watchlisted = !on;
            PL.toast(full.title + (on ? ' removed from' : ' added to') + ' your Plex watchlist');
            changed();
          }, function (err) { PL.toast(PL.errorMessage(err)); });
        },
      };
    });
  }
})();
