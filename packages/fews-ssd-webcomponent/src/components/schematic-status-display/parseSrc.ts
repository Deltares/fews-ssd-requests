/**
 * Splits the url of a drawing into the base url of the web services and the id of the panel.
 * "ssd" can also be a part of the host, of the path or of the id: only a complete segment of the path counts.
 */
export function parseSrc(src: string): { endPoint: string; panelId: string } {
  const url = new URL(src, document.baseURI)
  const panelId = url.searchParams.get('ssd') ?? ''

  const segments = url.pathname.split('/')
  const index = segments.lastIndexOf('ssd')
  // Without such a segment the index is -1, which leaves out only the last segment
  url.pathname = [...segments.slice(0, index), ''].join('/')
  url.search = ''
  url.hash = ''
  return { endPoint: url.href, panelId }
}
