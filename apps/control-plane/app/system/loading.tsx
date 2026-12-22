import PageLoading from "@/components/shell/PageLoading";
import { VersionsLoading } from "@/components/versions/VersionsLoading";

export default function Loading() {
  return <VersionsLoading><PageLoading /></VersionsLoading>;
}
