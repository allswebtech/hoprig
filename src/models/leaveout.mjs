// The tool that is left out of a chat that does not use it: its definition is sent in every request. Workflow is
// for a person who chose many agents; a chat brings it back with its many-agents chip (a new start). A terminal
// session has no chip and cannot know, so it leaves nothing out. ScheduleWakeup stays: the loop skill calls it.

export const LEAVE_OUT = Object.freeze(['Workflow']);
