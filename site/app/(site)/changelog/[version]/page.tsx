// /changelog/<version>/: one release's whole block (lib/changelog.mjs), made at build time for every release.
import { ContentPage } from '../../Content';
import { allPages, metaOf, pageAt } from '../../site-pages';

type Props = { params: Promise<{ version: string }> };
export const dynamicParams = false;
export const generateStaticParams = async () => (await allPages()).filter((p) => p.kind === 'release').map((p) => ({ version: String(p.data.version) }));
export const generateMetadata = async ({ params }: Props) => metaOf(await pageAt(`/changelog/${(await params).version}/`));

export default async function Page({ params }: Props) {
  return <ContentPage page={await pageAt(`/changelog/${(await params).version}/`)} />;
}
