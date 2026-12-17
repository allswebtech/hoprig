// The use cases in four groups, from the reasons people use Hoprig (the same pages and addresses): the landing page
// shows each group's first three, /use-cases/ all of them. The order here is the order everywhere (cards, pager,
// llms.txt).
export const USE_CASE_GROUPS = [
  { id: 'start-and-set-up', name: 'Start and set up', slugs: ['not-a-developer', 'new-computer', 'new-project-from-a-brief', 'messy-ai-project', 'api-key-or-gateway'] },
  { id: 'several-computers-and-the-phone', name: 'Several computers and the phone', slugs: ['code-from-your-phone', 'two-computers-one-workspace', 'server-from-the-dashboard', 'always-on-coding-machine', 'see-it-on-your-phone', 'team-machines'] },
  { id: 'keep-going', name: 'Keep going', slugs: ['usage-limit', 'limit-lasts-longer', 'work-while-you-sleep', 'what-needs-you', 'tell-the-assistant', 'ai-team'] },
  { id: 'in-order-and-ready-for-real-use', name: 'In order and ready for real use', slugs: ['production-ready', 'review-ai-changes', 'ship-it-live', 'parallel-sessions', 'plan-with-ai', 'freelancer-agency'] },
];
const ORDER = USE_CASE_GROUPS.flatMap((g) => g.slugs);
export const useCaseSlug = (url) => url.split('/')[2];
/** A use case's place in the groups' order (1 first); a page no group names comes last. */
export const useCaseRank = (url) => ORDER.indexOf(useCaseSlug(url)) + 1 || 99;
