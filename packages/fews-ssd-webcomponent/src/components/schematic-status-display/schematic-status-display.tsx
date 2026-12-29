import { Component, Element, Event, EventEmitter, Method, Prop, Watch } from '@stencil/core'
import {
  FEWS_NAMESPACE,
  addKeyDownListener,
  addLeftClickAction,
  ClickType,
  getUrlForAction,
  SsdWebserviceProvider,
  ActionRequest
} from '@deltares/fews-ssd-requests'
import { parseSrc } from './parseSrc'

export interface SchematicStatusDisplayLoadError {
  /** The url that could not be drawn */
  src: string
  /** Why it could not be drawn */
  reason: unknown
  /** The HTTP status, when the server answered with an error */
  status?: number
}

export interface SchematicStatusDisplayActionError {
  panelId: string
  objectId: string
  clickType: string
  /** Why there is no answer to the click */
  reason: unknown
}

/** For all of a request: the transform function, the answer and its content */
const REQUEST_TIMEOUT_MS = 60_000

interface DrawingRequest {
  src: string
  /** Only for a refresh. Otherwise the transform function decides. */
  cache?: 'reload'
  controller: AbortController
  timer?: ReturnType<typeof setTimeout>
  /** Resolves when the request is drawn, failed or cancelled */
  done: Promise<void>
  finish: () => void
}

@Component({
  tag: 'schematic-status-display',
  styleUrl: 'schematic-status-display.css',
  shadow: false,
})
export class SchematicStatusDisplay {
  /**
   * The url to fetch the schematic status display svg.
   * Without a url there is no drawing.
   */
  @Prop() src: string;

  /**
   * Transform request function used in the SSD Webservice Provider
   */
  @Prop() transformRequestFn?: (request: Request) => Promise<Request>

  /**
   * The drawing of `src` could not be loaded: an HTTP error, no connection, no complete answer within
   * 60 seconds (the `reason` is a `TimeoutError`), or an answer that is not an SVG.
   * The previous drawing, if any, is still shown. Not dispatched for a request that was replaced by a newer one.
   */
  @Event({ bubbles: false, composed: false, cancelable: false }) loadError: EventEmitter<SchematicStatusDisplayLoadError>

  /**
   * The action of a clicked element could not be loaded.
   * A click asks for more than one click type, so there can be one event for each `clickType`.
   */
  @Event({ bubbles: false, composed: false, cancelable: false }) actionError: EventEmitter<SchematicStatusDisplayActionError>

  // Of the drawing that is shown, which is not always the drawing of `src`
  panelId = ''
  ssdProvider!: SsdWebserviceProvider

  @Element() el: HTMLElement;

  // The request that is not answered yet
  private request?: DrawingRequest
  // The request that was cancelled because the component was removed
  private interruptedRequest?: DrawingRequest
  // The src that was asked for last, answered or not
  private requestedSrc?: string
  private drawing?: SVGElement
  private hasRendered = false

  /**
   * Loads the drawing of the same `src` again, from the server and not from the cache of the browser.
   * The current drawing is shown until the new one replaces it. The promise never rejects: it resolves after
   * the `load` or `loadError` event, or when the request is replaced by a newer one or the component is removed.
   * During a refresh of the same `src` it waits for that one, so the drawing can be from just before this call.
   */
  @Method()
  async refresh(): Promise<void> {
    if (!this.src || !this.el.isConnected) return
    // Do not restart a refresh that is not ready, or a slow server would never get to answer
    const isRefreshing = this.request?.src === this.src && this.request.cache === 'reload'
    await (isRefreshing ? this.request.done : this.startRequest('reload'))
  }

  @Watch('src')
  srcChanged() {
    this.loadChangedSrc()
  }

  connectedCallback() {
    if (!this.el.isConnected) return
    const interrupted = this.interruptedRequest
    this.interruptedRequest = undefined
    if (this.src && interrupted?.src === this.src) void this.startRequest(interrupted.cache)
    else this.loadChangedSrc()
  }

  componentDidLoad() {
    this.hasRendered = true
    this.loadChangedSrc()
  }

  disconnectedCallback() {
    // Only moved to another place in the document
    if (this.el.isConnected) return
    // To ask again when the component is put back
    this.interruptedRequest ??= this.request
    this.cancelRequest()
  }

  private loadChangedSrc() {
    if (!this.hasRendered || !this.el.isConnected) return
    if (!this.src) {
      this.cancelRequest()
      this.requestedSrc = undefined
      this.drawing?.remove()
      this.drawing = undefined
    } else if (this.src !== this.requestedSrc) {
      void this.startRequest()
    }
  }

  private cancelRequest() {
    const request = this.request
    if (!request) return
    this.releaseRequest(request)
    request.controller.abort()
    request.finish()
  }

  /** From here on, a late answer or failure of the request is ignored */
  private releaseRequest(request: DrawingRequest) {
    clearTimeout(request.timer)
    this.request = undefined
  }

  private startRequest(cache?: 'reload'): Promise<void> {
    this.cancelRequest()
    let finish!: () => void
    const done = new Promise<void>(resolve => { finish = resolve })
    const request: DrawingRequest = { src: this.src, cache, controller: new AbortController(), done, finish }
    this.request = request
    this.requestedSrc = request.src
    request.timer = setTimeout(() => {
      const reason = new DOMException('no complete answer in time', 'TimeoutError')
      this.failRequest(request, reason)
      request.controller.abort(reason)
    }, REQUEST_TIMEOUT_MS)
    void this.loadSvg(request)
    return done
  }

  private failRequest(request: DrawingRequest, reason: unknown) {
    if (this.request !== request) return
    this.releaseRequest(request)
    const response = (reason as Error | undefined)?.cause
    this.loadError.emit({ src: request.src, reason, status: response instanceof Response ? response.status : undefined })
    request.finish()
  }

  private getClickRequest(element: SVGElement | HTMLElement, clickType: ClickType): ActionRequest {
    const objectId = element.getAttributeNS(FEWS_NAMESPACE, 'id');
    return {
      panelId: this.panelId,
      objectId,
      clickType,
      config: true
    }
  }

  private async handleAction(request: ActionRequest) {
    const { panelId, objectId, clickType } = request
    let results: Awaited<ReturnType<SsdWebserviceProvider['getAction']>>['results']
    try {
      results = (await this.ssdProvider.getAction(request)).results
      if (!Array.isArray(results)) throw new Error('response does not contain results')
    } catch (reason) {
      if (this.el.isConnected) this.actionError.emit({ panelId, objectId, clickType, reason })
      return
    }
    if (!this.el.isConnected) return

    const detail = {
      panelId,
      objectId,
      clickType,
      relativeUrl: encodeURI(getUrlForAction(request)),
      results
    };
    this.el.dispatchEvent(new CustomEvent('action', { detail }));

    // Web OC specific event for topology navigation by node id.
    for (const result of results) {
      if (result.type !== 'SELECT_TOPOLOGY_NODE_BY_ID') continue;
      const nodeId = result.requests?.[0]?.request;
      if (!nodeId) continue;
      this.el.dispatchEvent(new CustomEvent('selectTopologyNode', {
        detail: {
          panelId,
          objectId,
          nodeId,
        }
      }));
    }
  }

  async dispatch(event: PointerEvent) {
    let element = event.target as SVGElement | HTMLElement;
    while (element && !element.getAttributeNS(FEWS_NAMESPACE, 'click')) {
      element = element.parentElement;
      if (!element) return;
    }

    const clickTypes = [ClickType.LEFTSINGLECLICK, ClickType.WEBOCDASHBOARD];
    const requests = clickTypes.map(clickType => this.getClickRequest(element, clickType));
    await Promise.all(requests.map(request => this.handleAction(request)));
  }

  private async loadSvg(request: DrawingRequest) {
    const { src, cache, controller } = request
    try {
      const { panelId, ssdProvider, svg } = await this.fetchSvg(src, { cache, signal: controller.signal })
      // Also when the request could not be cancelled any more, only the answer to the latest one is drawn
      if (this.request !== request) return
      this.draw(svg)
      this.panelId = panelId
      this.ssdProvider = ssdProvider
    } catch (reason) {
      this.failRequest(request, reason)
      return
    }
    this.releaseRequest(request)
    this.el.dispatchEvent(new CustomEvent('load', { detail: { src } }))
    request.finish()
  }

  private async fetchSvg(src: string, options: { cache?: RequestCache, signal: AbortSignal }) {
    const { endPoint, panelId } = parseSrc(src)
    const ssdProvider = new SsdWebserviceProvider(endPoint, {
      // The function can be replaced between two requests
      transformRequestFn: request => this.transformRequestFn?.(request) ?? Promise.resolve(request)
    })
    return { panelId, ssdProvider, svg: await ssdProvider.getSvg(src, options) }
  }

  private draw(svg: SVGElement) {
    const previous = this.el.children[0]
    // All in the same task, so there is never a frame with two drawings or without one
    try {
      // A host can restore styles that its Content Security Policy blocked in insertBefore, so prepare the drawing after it
      this.el.insertBefore(svg, previous ?? null)
      this.prepare(svg)
    } catch (reason) {
      svg.remove()
      throw reason
    }
    previous?.remove()
    this.drawing = svg
  }

  private prepare(svg: SVGElement) {
    const initialWidth = svg.getAttribute('width')
    const initialHeight = svg.getAttribute('height')
    svg.setAttribute('width', '100%')
    svg.setAttribute('height', '100%')
    if (!svg.hasAttribute('viewBox')) svg.setAttribute('viewBox', `0 0 ${initialWidth} ${initialHeight}`)

    svg.addEventListener('click', (event) => { if (event.currentTarget === event.target) event.stopPropagation() })
    addLeftClickAction(svg, this.dispatch.bind(this))
    addKeyDownListener(svg, ['Enter'], this.dispatch.bind(this))
  }
}
