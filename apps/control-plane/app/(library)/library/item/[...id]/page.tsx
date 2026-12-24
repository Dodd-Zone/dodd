// One document as a page of its own (/library/item/vault/decisions/ledger/README.md): the panel of the Library with the whole page for itself.

import { DocumentPage } from "@/components/library/DocumentPanel";
import { recordMeta } from "@/lib/page-titles";
import { loadDocument } from "@/lib/pages/document";
import { idOf } from "@/lib/pages/words";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string[] }> };

export async function generateMetadata({ params }: Props) {
  const id = (await params).id.map(idOf).join("/");
  return recordMeta("/library/item", id, (await loadDocument(id)).title);
}

export default async function Page({ params }: Props) {
  const id = (await params).id.map(idOf).join("/");
  return <DocumentPage id={id} view={loadDocument(id)} />;
}
