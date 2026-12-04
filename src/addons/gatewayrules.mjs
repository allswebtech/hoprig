// The rules of a gateway's name and short name, with the words that say them: one source for the server's check
// (src/addons/gateways.mjs checkDefinition) and the Add a gateway form (web/gatewaydefine.js), which marks a part that
// breaks one at once. Pure, with no import of its own: the dashboard serves this one file to the page
// (src/server/static.mjs FILE_MOUNTS).

/** A short name: lower-case letters, digits and "-", starting with a letter, at most 31. */
export const ID_RE = /^[a-z][a-z0-9-]{0,30}$/;
export const ID_HINT = 'lower-case letters, digits and -, starting with a letter (at most 31)';
/** A name is only ever shown as text: letters of any script (with their marks), digits, spaces and a few signs. */
export const TITLE_RE = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._()+-]{0,39}$/u;
export const TITLE_HINT = 'up to 40 letters, digits, spaces and . _ ( ) + -';
