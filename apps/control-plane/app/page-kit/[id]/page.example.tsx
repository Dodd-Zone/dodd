import { PageTitle } from "@/components/shell/TopBar";
import { ReadAgain } from "../ReadAgain";

export const metadata = { title: "Page kit · Task" };

export default async function PageKitRecord({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <>
      <PageTitle title={`Task ${id}`} trail={[{ href: "/page-kit", label: "Page kit" }]} />
      <ReadAgain asOf={Date.now()} />
    </>
  );
}
