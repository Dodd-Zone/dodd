import { PageHeading } from "@/components/ui/PageFrame";

export const metadata = { title: "Page kit · Task" };

export default async function PageKitRecord({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PageHeading title={`Task ${id}`} trail={[{ href: "/page-kit", label: "Page kit" }]} />;
}
