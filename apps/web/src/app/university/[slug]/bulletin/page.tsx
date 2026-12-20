import { isoWeekKey } from "@coppergate/university";
import { BulletinView } from "./bulletin-view";

export default async function BulletinPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <BulletinView slug={slug} week={isoWeekKey(new Date())} />;
}
