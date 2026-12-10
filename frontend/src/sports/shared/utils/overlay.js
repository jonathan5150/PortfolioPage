// Things floating over the page that aren't part of it (the development
// Claude chat, marked data-overlay): tapping, typing or the phone keyboard
// opening there changes nothing on the page. Every "a tap elsewhere closes
// it" listener (an open game, FILTER, the menus, the day picker) skips them.
export const onOverlay = (target) => Boolean(target?.closest?.('[data-overlay]'));

// a text box in an overlay has focus (its keyboard may be up)
export const typingInOverlay = () =>
  typeof document !== 'undefined' && onOverlay(document.activeElement);
