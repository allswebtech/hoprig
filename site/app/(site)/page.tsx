// The landing page: the first screen, Why Hoprig, See it work, then the rest of the content's bands with the story
// after the three things, in the frame.
import { landing } from './content';
import { Frame } from './Frame';
import { Hero } from './Hero';
import { Sections } from './Sections';
import { JsonLd, metaOf, pageAt } from './site-pages';
import { SeeItWork } from './SeeItWork';
import { Story } from './Story';
import './landing.css';
import './story.css';
import './sections.css';

const words = landing();

export const generateMetadata = async () => metaOf(await pageAt('/'));

export default async function Home() {
  const page = await pageAt('/');
  return (
    <Frame page={page} className="kind-home">
      <Hero page={words} />
      {/* See it work follows Why Hoprig; the story follows the three things and their proof line. */}
      <Sections body={words.body} data={words.data} after={{ 'why-hoprig': <SeeItWork />, 'what-does-hoprig-do': <Story /> }} />
      <JsonLd page={page} />
    </Frame>
  );
}
