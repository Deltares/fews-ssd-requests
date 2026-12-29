# schematic-status-display

Shows the drawing of a schematic status display, and asks the web services for the action of a clicked element.

```js
const display = document.querySelector('schematic-status-display')

display.addEventListener('load', event => console.log('Shown:', event.detail.src))
display.addEventListener('loadError', event => {
  const { src, status, reason } = event.detail
  // The drawing on the screen, if any, is an older one: tell the user
  console.warn('Not shown:', src, status ?? reason)
})

// "Retry", or the newest drawing of an address that stays the same
await display.refresh()
```

- Only the answer to the latest request is drawn. An older request is cancelled, without an event.
- A request has 60 seconds for all of it: the transform function, the answer and its content. After that it is
  cancelled, with a `loadError` of which the `reason` is a `TimeoutError`.
- When `src` changes faster than the server answers, no request gets ready: nothing is drawn, and there is no event. A
  host that plays through time must wait for `load` or `loadError` before it takes the next step.
- When a request fails, the previous drawing stays. The clicks on it still belong to that drawing, not to the new `src`.
- Without a `src` there is no drawing.
- A component that is removed from the document does not draw or dispatch events. When it is put back it only loads
  a drawing that it did not get before. Call `refresh()` for a newer one.
- `refresh()` during a refresh of the same `src` waits for that one, so it can give data from just before the call.
- `refresh()` replaces the cache mode of the transform function by `reload`, except `no-store`. A normal load keeps it.

## Events of the drawing and its actions

These events are not in the generated list below. No event of this component bubbles.

| Event                | `detail`                                                | When                                                           |
| -------------------- | ------------------------------------------------------- | -------------------------------------------------------------- |
| `load`               | `{ src }`                                               | A drawing is shown, also after `refresh()`                     |
| `action`             | `{ panelId, objectId, clickType, relativeUrl, results }` | The web services gave the action of a clicked element          |
| `selectTopologyNode` | `{ panelId, objectId, nodeId }`                         | An action selects a topology node, dispatched after `action`   |

<!-- Auto Generated Below -->


## Properties

| Property             | Attribute | Description                                                                           | Type                                     | Default     |
| -------------------- | --------- | ------------------------------------------------------------------------------------- | ---------------------------------------- | ----------- |
| `src`                | `src`     | The url to fetch the schematic status display svg. Without a url there is no drawing. | `string`                                 | `undefined` |
| `transformRequestFn` | --        | Transform request function used in the SSD Webservice Provider                        | `(request: Request) => Promise<Request>` | `undefined` |


## Events

| Event         | Description                                                                                                                                                                                                                                                                                    | Type                                             |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `actionError` | The action of a clicked element could not be loaded. A click asks for more than one click type, so there can be one event for each `clickType`.                                                                                                                                                | `CustomEvent<SchematicStatusDisplayActionError>` |
| `loadError`   | The drawing of `src` could not be loaded: an HTTP error, no connection, no complete answer within 60 seconds (the `reason` is a `TimeoutError`), or an answer that is not an SVG. The previous drawing, if any, is still shown. Not dispatched for a request that was replaced by a newer one. | `CustomEvent<SchematicStatusDisplayLoadError>`   |


## Methods

### `refresh() => Promise<void>`

Loads the drawing of the same `src` again, from the server and not from the cache of the browser.
The current drawing is shown until the new one replaces it. The promise never rejects: it resolves after
the `load` or `loadError` event, or when the request is replaced by a newer one or the component is removed.
During a refresh of the same `src` it waits for that one, so the drawing can be from just before this call.

#### Returns

Type: `Promise<void>`




----------------------------------------------

*Built with [StencilJS](https://stenciljs.com/)*
