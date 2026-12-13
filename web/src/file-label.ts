type FileLocation = { repository: string; path: string };

/** Show just enough trailing path components to identify this file among its peers. */
export function fileLabel(file: FileLocation, peers: FileLocation[]) {
  const location = `${file.repository}/${file.path}`;
  const others = peers
    .filter((peer) => peer.repository !== file.repository || peer.path !== file.path)
    .map((peer) => `/${peer.repository}/${peer.path}`);
  let start = location.lastIndexOf("/");
  while (start > 0 && others.some((other) => other.endsWith(location.slice(start)))) {
    start = location.lastIndexOf("/", start - 1);
  }
  return location.slice(start + 1);
}
