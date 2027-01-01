mergeInto(LibraryManager.library, {
  GameEyeRequestId: function () {
    var r = window['__gameEyeRequest'];
    if (!r || !Number.isInteger(r['id']) || r['id'] <= 0 || r['id'] > 2147483647 ||
        !Number.isFinite(r['x']) || r['x'] < 0 || r['x'] > 1 ||
        !Number.isFinite(r['y']) || r['y'] < 0 || r['y'] > 1) return 0;
    return r['id'];
  },
  GameEyeCoordinate: function (axis) {
    return window['__gameEyeRequest'][axis ? 'y' : 'x'];
  },
  GameEyePublish: function (json) {
    var snapshot = JSON.parse(UTF8ToString(json));
    var request = window['__gameEyeRequest'];
    if (!request || request['id'] !== snapshot['id']) return;
    window['__gameEyeRequest'] = null;
    window['__gameEyeResponse'] = snapshot;
  }
});
