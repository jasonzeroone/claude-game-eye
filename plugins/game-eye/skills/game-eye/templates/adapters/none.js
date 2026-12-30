/*@dev-only:start*/
// adapters/none.js: the eye with no engine. DEV ONLY. For plain DOM pages, WebGL or other engines where you want
// status, errors, state(), watch, view screenshots, key/click input and your own commands. Ray tools answer
// "not supported by none adapter": add a custom adapter (see the contract in eye.js) to get them.
//   noneAdapter({ canvas? })

export function noneAdapter(opts = {}) {
  return {
    name: 'none',
    canvas: opts.canvas || document.querySelector('canvas') || null,
  };
}
/*@dev-only:end*/
