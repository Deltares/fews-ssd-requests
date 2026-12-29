/**
 * The SsdWebserviceProvider class is used to obtain
 * Schematic Status Display (SSD) data and process it
 */

import { getUrlForAction } from "./requestbuilder/getUrlForAction.js";
import type { ActionRequest } from "./response/requests/actionRequest.js";
import { ElementAction } from "./response/action/elementAction.js";
import { FEWS_NAMESPACE } from "./response/FEWS_NAME_SPACE.js";
import { CapabilitiesParsers } from "./parser/capabilitiesParsers.js";
import { TimeSeriesResponse as FewsPiTimeSeriesResponse } from "@deltares/fews-pi-requests";
import { SvgElementParser } from "./parser/svgElementParser.js";
import {
  PiRestService,
  RequestOptions,
  type TransformRequestFunction,
} from "@deltares/fews-web-oc-utils";
import {
  ExcludeGroups,
  ExcludeGroupsDisplayName,
  SsdActionsResponse,
  SsdGetCapabilitiesResponse,
} from "./response/index.js";

export interface GetSvgOptions {
  /** Cancels the request */
  signal?: AbortSignal;
  /**
   * How the request uses the cache of the browser, for example "reload" to
   * always get the drawing from the server. This is not a request header of the
   * page, so it does not cause a CORS preflight. Without it, the cache mode of
   * the transform function is used. A "no-store" of that function always stays.
   */
  cache?: RequestCache;
}

export class SsdWebserviceProvider {
  private readonly _ssdUrl: string;
  private readonly _piUrl: string;
  private readonly SSD_ENDPOINT = "ssd";
  private readonly PI_ENDPOINT = "";
  private readonly piWebservice: PiRestService;
  private readonly ssdWebservice: PiRestService;
  private readonly transformRequestFn?: TransformRequestFunction;

  /**
   * Constructor for SsdWebserviceProvider
   *
   * @param url the base url where the SSD servive is available
   * @param {Object} [options] Optional constructor options
   * @param {TransformRequestFunction} [options.transformRequestFn] A function that can be used to modify the Request
   * before it is sent to the server. This function takes a Request as a parameter and returns the modified Request.
   * If this option is not specified, the Request will be sent as is.
   */
  constructor(
    url: string,
    options: { transformRequestFn?: TransformRequestFunction } = {}
  ) {
    if (!url.endsWith("/")) {
      url += "/";
    }
    this._ssdUrl = url + this.SSD_ENDPOINT;
    this._piUrl = url + this.PI_ENDPOINT;
    this.transformRequestFn = options.transformRequestFn;
    this.piWebservice = new PiRestService(
      this._piUrl,
      options.transformRequestFn
    );
    this.ssdWebservice = new PiRestService(
      this._ssdUrl,
      options.transformRequestFn
    );
  }

  /**
   * Retrieve the drawing of an SSD panel
   *
   * @param url the complete url of the drawing
   * @param {Object} [options] Optional request options
   * @param {AbortSignal} [options.signal] Cancels the request
   * @param {RequestCache} [options.cache] How the request uses the cache of the browser
   */
  public async getSvg(
    url: string,
    options: GetSvgOptions = {}
  ): Promise<SVGElement> {
    const requestOptions = new RequestOptions();
    requestOptions.relativeUrl = false;
    const webservice = new PiRestService(this._ssdUrl, (request) =>
      this.transformSvgRequest(request, options)
    );
    const svgResponse = await webservice.getDataWithParser(
      url,
      requestOptions,
      new SvgElementParser()
    );
    return svgResponse.data;
  }

  private async transformSvgRequest(
    request: Request,
    { signal, cache }: GetSvgOptions
  ): Promise<Request> {
    // The signal comes first: a transform function can set a signal of its own.
    // The cache mode comes last: a transform function can make a new request.
    // Without one, the request of the transform function stays as it is.
    const cancellable = signal ? new Request(request, { signal }) : request;
    const transformed = this.transformRequestFn
      ? await this.transformRequestFn(cancellable)
      : cancellable;
    signal?.throwIfAborted();
    if (!cache || transformed.cache === "no-store") return transformed;
    // A request that is made with other options forgets only its referrer
    const { referrer, referrerPolicy } = transformed;
    return new Request(transformed, { cache, referrer, referrerPolicy });
  }

  /**
   * Retrieve the SSD actions for a specific SVG element on a specific panel
   * Raises an error if the element is not part of the FEWS namespace
   */
  public async getActionFromElement(
    element: SVGElement,
    actionRequest: ActionRequest
  ): Promise<ElementAction> {
    const objectId = element.getAttributeNS(FEWS_NAMESPACE, "id");
    if (objectId == null) {
      throw new Error(`No element with 'fews:id=${objectId}] present`);
    }
    actionRequest.objectId = objectId;
    const promise = this.getAction(actionRequest);
    return promise.then((action) => {
      return { id: objectId, action: action };
    });
  }

  /**
   * Retrieve a PI timeseries using the request path supplied in a action
   */
  public async fetchPiRequest(
    request: string
  ): Promise<FewsPiTimeSeriesResponse> {
    const result = await this.piWebservice.getData<FewsPiTimeSeriesResponse>(
      request
    );
    return result.data;
  }

  /**
   * Retrieve the SSD actions for a specific object id on a specific panel
   */
  public async getAction(
    actionRequest: ActionRequest
  ): Promise<SsdActionsResponse> {
    const url = getUrlForAction(actionRequest);
    const result = await this.ssdWebservice.getData<SsdActionsResponse>(url);
    return result.data;
  }

  /**
   * Get the url to retrieve an SSD panel
   */
  public urlForPanel(panelName: string, date: Date): string {
    const dateString = date.toISOString().split(".")[0] + "Z";
    const request =
      "?request=GetDisplay&ssd=" + panelName + "&time=" + dateString;
    return encodeURI(this._ssdUrl + request);
  }

  /**
   * Retrieve the SSD capabilities
   */
  public async getCapabilities(
    excludeGroups?: ExcludeGroups
  ): Promise<SsdGetCapabilitiesResponse> {
    const excludedGroupsNames: string[] = excludeGroups?.displayGroups.map(
      (group: ExcludeGroupsDisplayName) => {
        return group.name;
      }
    ) || [];
    const parser = new CapabilitiesParsers(excludedGroupsNames);
    const result =
      await this.ssdWebservice.getDataWithParser<SsdGetCapabilitiesResponse>(
        "?request=GetCapabilities&format=application/json",
        new RequestOptions(),
        parser
      );
    return result.data;
  }
}
