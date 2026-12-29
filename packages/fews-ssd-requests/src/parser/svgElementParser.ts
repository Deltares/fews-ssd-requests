import { ResponseParser } from "./responseParser.js";

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'

export class SvgElementParser implements ResponseParser<SVGElement> {
    async parse(response: any): Promise<SVGElement> {
        const parser = new DOMParser();
        const text = await response.text()
        const svgDoc = parser.parseFromString(text, "text/xml");
        // Browsers can keep the part of the document before the error, which
        // would be a drawing that is not complete
        if (svgDoc.querySelector('parsererror')) throw new Error('response is not valid XML')
        // Not a svg somewhere in the document, like the logo on a login page
        const element = svgDoc.documentElement
        // Without the namespace it is not a drawing: nothing would be visible
        if (element?.localName !== 'svg' || element.namespaceURI !== SVG_NAMESPACE) throw new Error('response is not a svg')
        return element as unknown as SVGElement
    }
}
