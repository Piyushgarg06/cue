/**
 * Pure state transition function for Cue.
 * States: 'hidden', 'following', 'engaged', each with an expanded flag.
 *
 * @param {{ mode: string, expanded: boolean } | string} state - Current state.
 * @param {string} event - Action event ('ALT_C', 'CTRL_HOLD', 'CURSOR_EXIT', 'ESC', 'SUBMIT', 'ALT_N', 'DISENGAGE')
 * @returns {{ mode: string, expanded: boolean, toString: Function, valueOf: Function }} New state.
 */
function makeState(mode, expanded) {
  return {
    mode,
    expanded: Boolean(expanded),
    toString() {
      return this.mode;
    },
    valueOf() {
      return this.mode;
    }
  };
}

function transition(state, event) {
  const current = typeof state === 'string'
    ? { mode: state === 'answering' ? 'engaged' : state, expanded: state === 'answering' }
    : { mode: state.mode || 'hidden', expanded: Boolean(state.expanded) };

  // 1. Alt+C toggles:
  // hidden -> following, restoring the last expanded flag
  // closing -> following (reverses close animation)
  // any visible -> closing (initiates two-phase close animation, remembering expanded)
  if (event === 'ALT_C') {
    if (current.mode === 'hidden') {
      return makeState('following', current.expanded);
    }
    if (current.mode === 'closing') {
      return makeState('following', current.expanded);
    }
    return makeState('closing', current.expanded);
  }

  // 2. Alt+N:
  // Ignored during closing
  // From any visible state -> engaged, collapsed, new chat
  if (event === 'ALT_N') {
    if (current.mode === 'closing') {
      return makeState('closing', current.expanded);
    }
    if (current.mode !== 'hidden') {
      return makeState('engaged', false);
    }
    return makeState('hidden', false);
  }

  // 3. ANIM_DONE completes transitions:
  if (event === 'ANIM_DONE') {
    if (current.mode === 'closing') {
      return makeState('hidden', current.expanded);
    }
    return makeState(current.mode, current.expanded);
  }

  switch (current.mode) {
    case 'hidden':
      return makeState('hidden', current.expanded);

    case 'closing':
      return makeState('closing', current.expanded);

    case 'following':
      // Ctrl held for threshold -> engaged
      if (event === 'CTRL_HOLD') {
        return makeState('engaged', current.expanded);
      }
      return makeState('following', current.expanded);

    case 'engaged':
      // Cursor exit or Esc -> following (keeps expanded)
      if (event === 'CURSOR_EXIT' || event === 'ESC' || event === 'DISENGAGE' || event === 'CTRL_RELEASE_OUTSIDE') {
        return makeState('following', current.expanded);
      }
      // Submit detected -> engaged, expanded
      if (event === 'SUBMIT') {
        return makeState('engaged', true);
      }
      return makeState('engaged', current.expanded);

    default:
      return makeState('hidden', false);
  }
}

module.exports = {
  transition,
  makeState
};
