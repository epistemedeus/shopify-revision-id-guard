export function isNewer(revisionId: string, lastRevisionId: string) {
  return revisionId > lastRevisionId;
}
