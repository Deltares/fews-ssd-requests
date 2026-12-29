import { describe, expect, it } from 'vite-plus/test'
import { parseSrc } from '../../src/components/schematic-status-display/parseSrc'

describe('parseSrc', () => {
  it.each([
    ['https://example.com/fews/rest/ssd?request=GetDisplay&ssd=panel', 'https://example.com/fews/rest/'],
    ['https://ssd.example.com/fews/rest/ssd?request=GetDisplay&ssd=panel', 'https://ssd.example.com/fews/rest/'],
    ['https://example.com/ssd-test/rest/ssd?request=GetDisplay&ssd=panel', 'https://example.com/ssd-test/rest/'],
    ['https://example.com/ssd/rest/ssd?request=GetDisplay&ssd=panel', 'https://example.com/ssd/rest/'],
    ['https://example.com/rest/ssd/?request=GetDisplay&ssd=panel', 'https://example.com/rest/'],
    ['https://example.com:8080/ssd?ssd=panel#ssd', 'https://example.com:8080/'],
    ['https://example.com/rest/display?ssd=panel', 'https://example.com/rest/'],
  ])('finds the end point of %s', (src, endPoint) => {
    expect(parseSrc(src)).toEqual({ endPoint, panelId: 'panel' })
  })

  it('decodes the id of the panel', () => {
    expect(parseSrc('https://example.com/ssd?ssd=my%20ssd%2F1').panelId).toBe('my ssd/1')
  })

  it('has no panel without an id in the url', () => {
    expect(parseSrc('https://example.com/ssd?request=GetDisplay').panelId).toBe('')
  })

  it('fails for a url that is not valid', () => {
    expect(() => parseSrc('https://')).toThrow()
  })
})
