// What a record whose key is "owner/repo#12" is, in words. Review and Inbound show the same record and name it alike.

export function repositoryRecord(key: string, type?: string | null, url?: string | null): { repository: string; number: string; kind: "Pull request" | "Issue" | null } | null {
  const [, repository, number] = /^(.+\/.+)#(\d+)$/.exec(key) ?? [];
  if (!repository) return null;
  const kind = /^pr\b|pull/.test(type ?? "") || /\/pull\/\d+/.test(url ?? "") ? "Pull request" : type === "issue" || /\/issues\/\d+/.test(url ?? "") ? "Issue" : null;
  return { repository, number: `#${number}`, kind };
}
