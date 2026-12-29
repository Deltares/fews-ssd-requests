import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

/** A request of the component, which the test answers when it wants */
interface Call {
  request: Request
  answer: (body: BodyInit, init?: ResponseInit) => void
  fail: () => void
}

interface Received {
  type: string
  detail: Record<string, unknown>
}

// The tests of the time limit replace the timers of the page
const realSetTimeout = globalThis.setTimeout.bind(globalThis)

const base = 'https://example.com/rest/ssd?request=GetDisplay&ssd='
const eventTypes = ['load', 'loadError', 'action', 'actionError', 'selectTopologyNode']

function drawing(name: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:fews="http://www.wldelft.nl/fews" width="40" height="20" data-name="${name}">
    <rect fews:id="${name}-gate" fews:click="true" tabindex="0" width="10" height="10"/>
  </svg>`
}

/** The behaviour of the component, the same for each way to build it */
export function describeDisplay(name: string, define: () => unknown): void {
  describe(name, () => {
    let calls: Call[]
    let events: Received[]
    let rejections: unknown[]
    let display: HTMLSchematicStatusDisplayElement

    const onRejection = (event: PromiseRejectionEvent) => {
      event.preventDefault()
      rejections.push(event.reason)
    }

    beforeEach(async () => {
      await define()
      calls = []
      events = []
      rejections = []
      vi.stubGlobal('fetch', (request: Request) => {
        // Does not listen to the signal: an answer can be on its way already
        return new Promise<Response>((resolve, reject) => {
          calls.push({
            request,
            answer: (body, init) => resolve(new Response(body, init)),
            fail: () => reject(new TypeError('Failed to fetch')),
          })
        })
      })
      window.addEventListener('unhandledrejection', onRejection)
      display = document.createElement('schematic-status-display')
      for (const type of eventTypes) {
        display.addEventListener(type, event => events.push({ type, detail: (event as CustomEvent).detail }))
      }
    })

    afterEach(async () => {
      vi.useRealTimers()
      display.remove()
      await settle()
      window.removeEventListener('unhandledrejection', onRejection)
      vi.unstubAllGlobals()
      expect(rejections).toEqual([])
    })

    /** Time for everything that should not happen */
    const settle = () => new Promise(resolve => realSetTimeout(resolve, 20))

    const shown = () => Array.from(display.children, child => (child as SVGElement).dataset.name)
    const typesOf = () => events.map(event => event.type)

    async function mount(src?: string) {
      if (src !== undefined) display.src = src
      document.body.append(display)
      await vi.waitFor(() => expect(display.classList).toContain('hydrated'))
      await settle()
    }

    async function mountWithDrawing(panel = 'a') {
      await mount(base + panel)
      calls[0].answer(drawing(panel))
      await settle()
      expect(shown()).toEqual([panel])
      expect(calls).toHaveLength(1)
      calls.length = 0
      events.length = 0
    }

    function click(id: string) {
      display.querySelector(`[*|id="${id}"]`)!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    }

    describe('order of the answers', () => {
      it('draws only the answer of the latest request', async () => {
        await mountWithDrawing()
        display.src = base + 'b'
        await settle()
        display.src = base + 'c'
        await settle()
        expect(calls.map(call => call.request.url)).toEqual([base + 'b', base + 'c'])

        calls[1].answer(drawing('c'))
        await settle()
        calls[0].answer(drawing('b'))
        await settle()

        expect(shown()).toEqual(['c'])
        expect(events).toEqual([{ type: 'load', detail: { src: base + 'c' } }])
      })

      it('does not draw an older answer while the latest is on its way', async () => {
        await mountWithDrawing()
        display.src = base + 'b'
        await settle()
        display.src = base + 'c'
        await settle()
        calls[0].answer(drawing('b'))
        await settle()

        expect(shown()).toEqual(['a'])
        expect(events).toEqual([])
      })

      it('cancels a request that is replaced', async () => {
        await mountWithDrawing()
        display.src = base + 'b'
        await settle()
        expect(calls[0].request.signal.aborted).toBe(false)
        display.src = base + 'c'
        await settle()

        expect(calls[0].request.signal.aborted).toBe(true)
        expect(calls[1].request.signal.aborted).toBe(false)
      })

      it('does not send a request that is replaced before its transform function is ready', async () => {
        await mountWithDrawing()
        const ready: (() => void)[] = []
        display.transformRequestFn = request => new Promise(resolve => ready.push(() => resolve(new Request(request.url))))
        display.src = base + 'b'
        display.src = base + 'c'
        await settle()
        for (const resolve of ready) resolve()
        await settle()

        expect(calls.map(call => call.request.url)).toEqual([base + 'c'])
      })

      it('goes back to an earlier src', async () => {
        await mountWithDrawing()
        display.src = base + 'b'
        await settle()
        display.src = base + 'a'
        await settle()
        calls[1].answer(drawing('a2'))
        await settle()
        calls[0].answer(drawing('b'))
        await settle()

        expect(shown()).toEqual(['a2'])
      })
    })

    describe('failed requests', () => {
      it('keeps the drawing and gives the status of an HTTP error', async () => {
        await mountWithDrawing()
        display.src = base + 'b'
        await settle()
        calls[0].answer('no', { status: 503 })
        await settle()

        expect(shown()).toEqual(['a'])
        expect(typesOf()).toEqual(['loadError'])
        expect(events[0].detail).toMatchObject({ src: base + 'b', status: 503 })
        expect(events[0].detail.reason).toBeInstanceOf(Error)
      })

      it('keeps the drawing without a connection', async () => {
        await mountWithDrawing()
        display.src = base + 'b'
        await settle()
        calls[0].fail()
        await settle()

        expect(shown()).toEqual(['a'])
        expect(typesOf()).toEqual(['loadError'])
        expect(events[0].detail).toMatchObject({ src: base + 'b', status: undefined })
        expect(events[0].detail.reason).toBeInstanceOf(TypeError)
      })

      it.each([
        ['JSON', '{"error":"no"}'],
        ['a page with a logo', `<html xmlns="http://www.w3.org/1999/xhtml"><body>${drawing('logo')}</body></html>`],
        ['half a drawing', drawing('half').slice(0, -10)],
        ['nothing', ''],
        ['an svg without its namespace', '<svg width="4" height="2"/>'],
        // An element that is not of SVG has no style, so it cannot become clickable
        ['a drawing that cannot be prepared', drawing('odd').replace('</svg>', '<gate xmlns="" fews:click="true"/></svg>')],
      ])('keeps the drawing when the answer is %s', async (_, body) => {
        await mountWithDrawing()
        display.src = base + 'b'
        await settle()
        calls[0].answer(body)
        await settle()

        expect(shown()).toEqual(['a'])
        expect(typesOf()).toEqual(['loadError'])
        expect(events[0].detail.src).toBe(base + 'b')
      })

      it('reports a src that is not a url', async () => {
        await mountWithDrawing()
        display.src = 'https://'
        await settle()

        expect(shown()).toEqual(['a'])
        expect(events).toMatchObject([{ type: 'loadError', detail: { src: 'https://' } }])
      })

      it('reports a transform function that fails', async () => {
        display.transformRequestFn = () => Promise.reject(new Error('not signed in'))
        await mount(base + 'a')

        expect(events).toMatchObject([{ type: 'loadError', detail: { src: base + 'a', reason: { message: 'not signed in' } } }])
      })

      it('does not report a request that was replaced', async () => {
        await mountWithDrawing()
        display.src = base + 'b'
        await settle()
        display.src = base + 'c'
        await settle()
        calls[0].fail()
        await settle()
        expect(events).toEqual([])

        calls[1].answer(drawing('c'))
        await settle()
        expect(typesOf()).toEqual(['load'])
      })

      it('does not bubble', async () => {
        const onParent = vi.fn()
        for (const type of eventTypes) document.body.addEventListener(type, onParent)
        await mount(base + 'a')
        calls[0].fail()
        await settle()
        for (const type of eventTypes) document.body.removeEventListener(type, onParent)

        expect(typesOf()).toEqual(['loadError'])
        expect(onParent).not.toHaveBeenCalled()
      })
    })

    describe('refresh', () => {
      it('replaces the drawing of the same src without a moment with two or none', async () => {
        await mountWithDrawing()
        const counts: number[] = []
        const observer = new MutationObserver(() => counts.push(display.children.length))
        observer.observe(display, { childList: true })

        const refreshed = display.refresh()
        await settle()
        expect(shown()).toEqual(['a'])
        calls[0].answer(drawing('newer'))
        await refreshed
        await settle()
        observer.disconnect()

        expect(calls.map(call => call.request.url)).toEqual([base + 'a'])
        expect(shown()).toEqual(['newer'])
        expect(counts).toEqual([1])
        expect(events).toEqual([{ type: 'load', detail: { src: base + 'a' } }])
      })

      it('goes past the browser cache without an extra header', async () => {
        await mountWithDrawing()
        // A new request does not have the cache mode of the first one
        display.transformRequestFn = async request => new Request(request.url)
        void display.refresh()
        await settle()

        expect(calls[0].request.cache).toBe('reload')
        expect([...calls[0].request.headers]).toEqual([])
      })

      it('loads again after a failure', async () => {
        await mount(base + 'a')
        calls[0].fail()
        await settle()
        void display.refresh()
        await settle()
        calls[1].answer(drawing('a'))
        await settle()

        expect(shown()).toEqual(['a'])
        expect(typesOf()).toEqual(['loadError', 'load'])
      })

      it('keeps the drawing and does not reject when it fails', async () => {
        await mountWithDrawing()
        const refreshed = display.refresh()
        await settle()
        calls[0].answer('no', { status: 500 })

        await expect(refreshed).resolves.toBeUndefined()
        expect(shown()).toEqual(['a'])
        expect(typesOf()).toEqual(['loadError'])
      })

      it('waits for a refresh that is not ready yet', async () => {
        await mountWithDrawing()
        const refreshes = [display.refresh()]
        await settle()
        refreshes.push(display.refresh())
        await settle()
        expect(calls).toHaveLength(1)
        calls[0].answer(drawing('newer'))
        await Promise.all(refreshes)

        expect(shown()).toEqual(['newer'])
        expect(typesOf()).toEqual(['load'])
      })

      it('is replaced by a new src', async () => {
        await mountWithDrawing()
        const refreshed = display.refresh()
        await settle()
        display.src = base + 'b'
        await settle()
        calls[1].answer(drawing('b'))
        await settle()
        calls[0].answer(drawing('newer'))
        await refreshed
        await settle()

        expect(shown()).toEqual(['b'])
        expect(events).toEqual([{ type: 'load', detail: { src: base + 'b' } }])
      })

      it('does nothing without a src', async () => {
        await mount()
        await display.refresh()
        expect(calls).toEqual([])
        expect(events).toEqual([])
      })
    })

    describe('settings of the transform function', () => {
      it('keeps all of them for a normal load', async () => {
        display.transformRequestFn = async request => new Request(request, { cache: 'no-store', referrerPolicy: 'no-referrer' })
        await mount(base + 'a')

        expect(calls[0].request.cache).toBe('no-store')
        expect(calls[0].request.referrerPolicy).toBe('no-referrer')
      })

      it('keeps the others for a refresh', async () => {
        await mountWithDrawing()
        display.transformRequestFn = async request => new Request(request, { referrerPolicy: 'no-referrer', credentials: 'include' })
        void display.refresh()
        await settle()

        expect(calls[0].request.cache).toBe('reload')
        expect(calls[0].request.referrerPolicy).toBe('no-referrer')
        expect(calls[0].request.credentials).toBe('include')
      })
    })

    describe('a request without an answer', () => {
      const useFakeTimers = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

      /** Whether the promises are settled, without waiting for one that never does */
      function follow(...promises: Promise<void>[]) {
        const settled = promises.map(() => false)
        promises.forEach((promise, index) => void promise.then(() => (settled[index] = true)))
        return settled
      }

      const never = new Promise<never>(() => {})

      it.each([
        ['the server is silent', () => {}],
        ['the content stalls', () => calls[0].answer(new ReadableStream())],
        ['the transform function never settles', () => {}],
      ])('ends once after 60 seconds when %s, also at the first load', async (name, stall) => {
        const hangs = name.startsWith('the transform')
        useFakeTimers()
        if (hangs) display.transformRequestFn = () => never
        await mount(base + 'a')
        stall()
        vi.advanceTimersByTime(58_000)
        await settle()
        expect(events).toEqual([])

        vi.advanceTimersByTime(3_000)
        await settle()
        expect(events).toMatchObject([{ type: 'loadError', detail: { src: base + 'a', reason: { name: 'TimeoutError' } } }])
        if (!hangs) expect(calls[0].request.signal.aborted).toBe(true)

        // The next one is not blocked
        calls.length = 0
        display.transformRequestFn = undefined
        const settled = follow(display.refresh())
        await settle()
        calls[0].answer(drawing('a'))
        await settle()
        vi.advanceTimersByTime(120_000)
        await settle()
        expect(settled).toEqual([true])
        expect(shown()).toEqual(['a'])
        expect(typesOf()).toEqual(['loadError', 'load'])
      })

      it('resolves every refresh that waits, and ignores an answer that is too late', async () => {
        await mountWithDrawing()
        useFakeTimers()
        const first = follow(display.refresh())
        await settle()
        const second = follow(display.refresh())
        await settle()
        expect([first, second]).toEqual([[false], [false]])
        vi.advanceTimersByTime(61_000)
        await settle()
        expect([first, second]).toEqual([[true], [true]])

        calls[0].answer(drawing('late'))
        await settle()
        expect(shown()).toEqual(['a'])
        expect(typesOf()).toEqual(['loadError'])
      })

      it.each([
        ['replaced', () => void (display.src = base + 'b')],
        ['cancelled without a src', () => void (display.src = undefined as unknown as string)],
        ['removed', () => display.remove()],
      ])('resolves a refresh that is %s, without a later event', async (_, end) => {
        await mountWithDrawing()
        useFakeTimers()
        const settled = follow(display.refresh())
        await settle()
        end()
        await settle()
        expect(settled).toEqual([true])

        // The request that replaced it, if any, is answered
        calls[1]?.answer(drawing('b'))
        await settle()
        expect(vi.getTimerCount()).toBe(0)
        vi.advanceTimersByTime(120_000)
        await settle()
        expect(typesOf()).not.toContain('loadError')
      })
    })

    describe('first load, removal and no src', () => {
      it('loads once with a src from the start', async () => {
        await mount(base + 'a')
        expect(calls).toHaveLength(1)
        expect(calls[0].request.cache).toBe('default')
      })

      it('loads once when the src comes later', async () => {
        await mount()
        expect(calls).toEqual([])
        display.src = base + 'a'
        await settle()
        expect(calls).toHaveLength(1)
      })

      it('loads once when the src is set right after it is added', async () => {
        document.body.append(display)
        display.src = base + 'a'
        await settle()
        expect(calls).toHaveLength(1)
      })

      it('does not draw or dispatch after it is removed', async () => {
        await mountWithDrawing()
        display.src = base + 'b'
        await settle()
        display.remove()
        await settle()
        expect(calls[0].request.signal.aborted).toBe(true)
        calls[0].answer(drawing('b'))
        await settle()

        expect(shown()).toEqual(['a'])
        expect(events).toEqual([])
      })

      it('does not report a failure after it is removed', async () => {
        await mount(base + 'a')
        display.remove()
        calls[0].fail()
        await settle()
        expect(events).toEqual([])
      })

      it('does not load while it is removed, and loads when it is put back', async () => {
        await mountWithDrawing()
        display.remove()
        display.src = base + 'b'
        await settle()
        expect(calls).toEqual([])

        document.body.append(display)
        await settle()
        expect(calls.map(call => call.request.url)).toEqual([base + 'b'])
      })

      it('asks again for a drawing that was on its way when it was removed', async () => {
        await mount(base + 'a')
        display.remove()
        await settle()
        document.body.append(display)
        await settle()
        expect(calls).toHaveLength(2)
        calls[1].answer(drawing('a'))
        await settle()
        expect(shown()).toEqual(['a'])
      })

      it('refreshes again when it was removed during a refresh', async () => {
        await mountWithDrawing()
        void display.refresh()
        await settle()
        display.remove()
        await settle()
        document.body.append(display)
        await settle()

        expect(calls.map(call => call.request.cache)).toEqual(['reload', 'reload'])
      })

      it('keeps its request when it is moved', async () => {
        await mount(base + 'a')
        const parent = document.body.appendChild(document.createElement('div'))
        parent.append(display)
        await settle()
        calls[0].answer(drawing('a'))
        await settle()
        parent.remove()

        expect(calls).toHaveLength(1)
        expect(shown()).toEqual(['a'])
      })

      it('has no drawing without a src', async () => {
        await mountWithDrawing()
        display.src = base + 'b'
        await settle()
        display.src = undefined as unknown as string
        await settle()
        calls[0].answer(drawing('b'))
        await settle()
        expect(shown()).toEqual([])
        expect(events).toEqual([])

        display.src = base + 'a'
        await settle()
        calls[1].answer(drawing('a'))
        await settle()
        expect(shown()).toEqual(['a'])
      })
    })

    describe('click actions', () => {
      const answer = (type: string) => JSON.stringify({ results: [{ type, requests: [{ request: 'node-1' }] }] })

      it('asks the end point of a host and path with "ssd"', async () => {
        await mount('https://ssd.example.com/ssd-test/rest/ssd?request=GetDisplay&ssd=a')
        calls[0].answer(drawing('a'))
        await settle()
        click('a-gate')
        await settle()

        const urls = calls.slice(1).map(call => new URL(call.request.url))
        const endPoint = 'https://ssd.example.com/ssd-test/rest/ssd'
        expect(urls.map(url => url.origin + url.pathname)).toEqual([endPoint, endPoint])
        expect(urls.map(url => url.searchParams.get('action'))).toEqual(['LEFTSINGLECLICK', 'WEBOCDASHBOARD'])
      })

      it('dispatches the answer, also when the other click type fails', async () => {
        await mountWithDrawing()
        click('a-gate')
        await settle()
        calls[1].answer('no', { status: 400 })
        calls[0].answer(answer('SELECT_TOPOLOGY_NODE_BY_ID'))
        await settle()

        expect(events).toHaveLength(3)
        expect(new Set(typesOf())).toEqual(new Set(['action', 'actionError', 'selectTopologyNode']))
        const failed = events.find(event => event.type === 'actionError')!
        expect(failed.detail).toMatchObject({ panelId: 'a', objectId: 'a-gate', clickType: 'WEBOCDASHBOARD' })
        const done = events.find(event => event.type === 'action')!
        expect(done.detail).toMatchObject({ panelId: 'a', objectId: 'a-gate', clickType: 'LEFTSINGLECLICK' })
      })

      it('belongs to the drawing that is shown, not to one that failed', async () => {
        await mountWithDrawing()
        display.src = base + 'b'
        await settle()
        calls[0].fail()
        await settle()
        click('a-gate')
        await settle()

        expect(new URL(calls[1].request.url).searchParams.get('ssd')).toBe('a')
      })

      it('does not dispatch after it is removed', async () => {
        await mountWithDrawing()
        click('a-gate')
        await settle()
        display.remove()
        calls[0].answer(answer('PDF'))
        calls[1].fail()
        await settle()

        expect(events).toEqual([])
      })
    })
  })
}
