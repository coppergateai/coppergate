import { BulletinView } from "../bulletin-view";

export default async function BulletinWeekPage({ params }: { params: Promise<{ slug: string; week: string }> }) {
  const { slug, week } = await params;
  return <BulletinView slug={slug} week={week} />;
}
