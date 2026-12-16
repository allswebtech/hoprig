// /changelog/: every release newest first, each with its version, its date and its top (the bold titles of its first
// points, taken as they are: lib/changelog.mjs), the rest folded under it, and a link to its own page. The whole text
// stays on this page, so every old address of a part of it (#0437-16-december-2026, a release's own headings) still
// leads here.
import { splitChangelog } from '../../../lib/changelog.mjs';
import { ContentPage } from '../Content';
import { metaOf, pageAt } from '../site-pages';

export const generateMetadata = async () => metaOf(await pageAt('/changelog/'));

export default async function Page() {
  const page = await pageAt('/changelog/');
  return <ContentPage page={{ ...page, body: splitChangelog(page.body, page.markdown) }} />;
}
