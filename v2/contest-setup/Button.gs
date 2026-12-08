/**
 * The SETUP button, a 168x48 PNG. Embedded so initContestSetup() can place the button
 * itself: an image assigned to a function is the scriptable form of a clickable Drawing.
 */
const SETUP_BUTTON_PNG =
  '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';
