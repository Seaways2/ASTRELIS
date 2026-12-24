export const libraryCommandMeta = (expectedRevision: number): LibraryCommandMeta => ({
  requestId: typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`,
  expectedRevision
});
/**
 * What a scan could not do, one source text per kind (translateMessage maps
 * each, joined by "；"): folders it could not finish, links leading out of the
 * library, files it skipped (unreadable or empty), files without a readable
 * audio stream, and files whose tags could not be read.
 */
export const libraryScanMessage = (scan: Pick<LibraryScanCommitResponse["scan"], "roots" | "failures">) => {
  const failures = scan.failures || [];
  const outsideLinks = failures.filter(failure => failure.code === "ELINKOUTSIDE");
  const pathKey = (value: string) => value.replace(/\//g, "\\").replace(/\\+$/, "").toLocaleLowerCase();
  const linkKeys = new Set(outsideLinks.map(failure => pathKey(failure.path)));
  const within = (value: string, root: string) => pathKey(value) === pathKey(root) || pathKey(value).startsWith(`${pathKey(root)}\\`);
  // A root whose only gaps are links out of the library is reported as those
  // links, not as a folder that failed to scan. Unreadable files (stat) and a
  // metadata reader that failed to load also make a root partial.
  const onlyOutsideLinks = (root: LibraryRootScanResult) => root.status === "partial"
    && root.unreadableDirectories.length > 0
    && root.unreadableDirectories.every(directory => linkKeys.has(pathKey(directory)))
    && !failures.some(failure => within(failure.path, root.path)
      && ((failure.stage === "stat" && failure.code !== "EMPTY_FILE") || (failure.stage === "metadata" && pathKey(failure.path) === pathKey(root.path))));
  const incompleteRoots = scan.roots.filter(root => root.status !== "complete" && !onlyOutsideLinks(root));
  const skippedFiles = failures.filter(failure => failure.stage === "stat").length;
  const noAudio = failures.filter(failure => failure.stage === "metadata" && failure.code === "NO_AUDIO_STREAM").length;
  const tagFailures = failures.filter(failure => failure.stage === "metadata" && failure.code !== "NO_AUDIO_STREAM").length;
  return [
    incompleteRoots.length ? `${incompleteRoots.length} 个音乐目录未完整扫描，旧曲目已安全保留` : "",
    outsideLinks.length ? `${outsideLinks.length} 个链接指向媒体库之外，已跳过` : "",
    skippedFiles ? `${skippedFiles} 个文件无法读取或是空文件，已跳过` : "",
    noAudio ? `${noAudio} 个文件没有可读取的音频内容，可能已损坏` : "",
    tagFailures ? `${tagFailures} 个文件的标签未能完整读取，旧分类信息已尽量保留` : ""
  ].filter(Boolean).join("；");
};
