// The chat's preview tool as the model is given it: its name, schema, description and the sentence the chat gets.
// Without imports on purpose: the MCP server of a chat's set-up (src/chat/setupmcp.mjs) lists it, and that server
// starts with every chat process, before Claude Code's first request. The tool itself is chattool.mjs.
export const PREVIEW_TOOL = 'preview';
export const PREVIEW_SCHEMA = Object.freeze({
  type: 'object', additionalProperties: false,
  properties: {
    action: { type: 'string', enum: ['list', 'start', 'stop', 'status'] },
    which: { type: 'string', maxLength: 80, description: 'a name from action list' },
  },
  required: ['action'],
});
export const PREVIEW_DESCRIPTION = 'Start, stop or look at the live preview of this project\'s website or app, when the owner says he wants to test, see, open or try it, or asks for a link. action list says what can be previewed. Pass which only when the conversation says which one is meant; when it does not and there are several, ask the owner in one short question. The owner gets the link on a card: never write an address yourself.';
export const PREVIEW_WORDS = 'Hoprig: when the owner wants to test, see or try this project\'s site or app, or asks for a link to it, call the tool preview; do not start a dev server or a tunnel yourself. While a preview runs, edit the files in its folder (the page updates by itself) and do not switch or merge branches there.';
